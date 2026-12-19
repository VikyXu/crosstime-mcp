// Real stdio JSON-RPC smoke test: spawns the built server and speaks MCP over stdin/stdout.
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(here, "..", "dist", "index.js");
const child = spawn(process.execPath, [entry], { stdio: ["pipe", "pipe", "pipe"] });

let stderr = "";
child.stderr.on("data", (d) => (stderr += d.toString()));

let buf = "";
const pending = new Map();
child.stdout.on("data", (chunk) => {
  buf += chunk.toString();
  let idx;
  while ((idx = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.id !== undefined && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  }
});

let nextId = 1;
function rpc(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout waiting for " + method)), 15000);
    pending.set(id, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}
function notify(method, params) {
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
}

const log = (...a) => console.log(...a);
let failures = 0;
function check(label, fn) {
  try {
    fn();
    log("  PASS", label);
  } catch (e) {
    failures++;
    log("  FAIL", label, "-", e.message);
  }
}

try {
  const init = await rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "smoke-test", version: "1.0.0" },
  });
  log("initialize ->", JSON.stringify(init.result.serverInfo), "protocol", init.result.protocolVersion);
  check("initialize ok", () => {
    assert.equal(init.result.serverInfo.name, "crosstime-mcp");
    assert.ok(init.result.capabilities.tools);
  });
  notify("notifications/initialized", {});

  const list = await rpc("tools/list", {});
  const names = list.result.tools.map((t) => t.name).sort();
  log("tools/list ->", names.join(", "));
  check("4 tools listed", () =>
    assert.deepEqual(names, ["check_timezone_overlap", "convert_time", "find_best_meeting_times", "get_crosstime_links"])
  );
  check("tools expose input schemas", () => {
    for (const t of list.result.tools) assert.equal(typeof t.inputSchema, "object");
  });

  const conv = await rpc("tools/call", {
    name: "convert_time",
    arguments: { from: "London", to: ["New York", "Singapore", "Tokyo"], date: "2026-03-15", time: "12:00" },
  });
  const c = conv.result.structuredContent;
  log("convert_time ->\n" + conv.result.content[0].text.split("\n\n{")[0]);
  check("convert_time no error", () => assert.ok(!conv.result.isError));
  check("London 12:00 on 2026-03-15 = New York 08:00 EDT", () => {
    assert.equal(c.targets[0].time, "08:00");
    assert.equal(c.targets[0].utcOffset, "UTC-04:00");
  });
  check("... = Singapore 20:00, Tokyo 21:00", () => {
    assert.equal(c.targets[1].time, "20:00");
    assert.equal(c.targets[2].time, "21:00");
  });

  const conv2 = await rpc("tools/call", {
    name: "convert_time",
    arguments: { from: "Tokyo", to: ["Los Angeles"], date: "2026-12-22", time: "09:00" },
  });
  check("Tokyo 09:00 Dec 22 = Los Angeles 16:00 Dec 21 (-1 day)", () => {
    const t = conv2.result.structuredContent.targets[0];
    assert.equal(t.time, "16:00");
    assert.equal(t.dayShift, -1);
  });

  const meet = await rpc("tools/call", {
    name: "find_best_meeting_times",
    arguments: {
      participants: [{ location: "New York", priority: true }, "London", "Tokyo"],
      date: "2026-12-22",
      durationMinutes: 60,
    },
  });
  const m = meet.result.structuredContent;
  log("find_best_meeting_times ->\n" + meet.result.content[0].text.split("\n\n{")[0]);
  check("find_best_meeting_times no error", () => assert.ok(!meet.result.isError));
  check("returns ranked options with all participants", () => {
    assert.ok(m.options.length >= 3);
    for (const o of m.options) assert.equal(o.participants.length, 3);
    for (let i = 1; i < m.options.length; i++) assert.ok(m.options[i - 1].score >= m.options[i].score);
  });
  check("planner deep link present", () => assert.match(m.plannerUrl, /^https:\/\/crosstime\.mesa-nova\.com\/planner\?/));

  const ov = await rpc("tools/call", {
    name: "check_timezone_overlap",
    arguments: { locations: ["London", "New York"], date: "2026-12-22" },
  });
  log("check_timezone_overlap ->\n" + ov.result.content[0].text.split("\n\n{")[0]);
  check("overlap London/New York = 3h", () => assert.equal(ov.result.structuredContent.overlapMinutes, 180));

  const links = await rpc("tools/call", { name: "get_crosstime_links", arguments: {} });
  log("get_crosstime_links ->", JSON.stringify(links.result.structuredContent));
  check("links point to live site with source=crosstime_mcp", () => {
    const l = links.result.structuredContent;
    assert.equal(l.converter.url, "https://crosstime.mesa-nova.com/?source=crosstime_mcp");
    assert.equal(l.planner.url, "https://crosstime.mesa-nova.com/planner?source=crosstime_mcp");
    assert.equal(l.pricing.url, "https://crosstime.mesa-nova.com/pricing?source=crosstime_mcp");
  });


  // Attribution audit: every CrossTime AI URL in every tool response must carry source=crosstime_mcp.
  const crosstimeUrls = (text) => (text.match(/https:\/\/crosstime\.mesa-nova\.com[^\s"'<>)\]\\]*/g) || []);
  const untracked = (text) =>
    crosstimeUrls(text).filter((u) => new URL(u).searchParams.get("source") !== "crosstime_mcp");
  for (const [name, res] of [
    ["convert_time", conv],
    ["convert_time (day shift)", conv2],
    ["find_best_meeting_times", meet],
    ["check_timezone_overlap", ov],
    ["get_crosstime_links", links],
  ]) {
    const payload = JSON.stringify(res.result ?? {});
    const found = crosstimeUrls(payload);
    check(name + ": returns CrossTime AI link(s), all with source=crosstime_mcp (" + found.length + ")", () => {
      assert.ok(found.length > 0, "no CrossTime AI URL found");
      assert.deepEqual(untracked(payload), []);
    });
  }
  const gcal = m?.options?.[0]?.googleCalendarUrl;
  check("Google Calendar details link carries source=crosstime_mcp", () => {
    const details = new URL(gcal).searchParams.get("details") || "";
    assert.ok(crosstimeUrls(details).length > 0);
    assert.deepEqual(untracked(details), []);
  });

  const bad = await rpc("tools/call", { name: "convert_time", arguments: { from: "Atlantis", to: ["London"] } });
  check("unknown location returns isError with suggestion", () => {
    assert.equal(bad.result.isError, true);
    assert.match(bad.result.content[0].text, /Could not resolve/);
  });

  const badArgs = await rpc("tools/call", { name: "find_best_meeting_times", arguments: { participants: ["London"] } });
  check("schema validation rejects <2 participants", () => assert.ok(badArgs.error || badArgs.result?.isError));

  const unknown = await rpc("tools/call", { name: "does_not_exist", arguments: {} });
  check("unknown tool returns JSON-RPC error", () => assert.ok(unknown.error || unknown.result?.isError));
} catch (e) {
  failures++;
  log("SMOKE ERROR", e);
} finally {
  child.stdin.end();
  child.kill();
}

check("no stderr output from server", () => assert.equal(stderr.trim(), ""));
log(failures === 0 ? "\nSTDIO SMOKE TEST: ALL PASSED" : "\nSTDIO SMOKE TEST: " + failures + " FAILURE(S)");
process.exit(failures === 0 ? 0 : 1);
