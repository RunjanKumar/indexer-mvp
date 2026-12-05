import test from "node:test";
import assert from "node:assert/strict";
import { parseRobots, isAllowed } from "../lib/robots.js";

const allowed = (txt, ua, path) => isAllowed(parseRobots(txt), ua, path).allowed;

test("empty robots.txt allows everything", () => {
  assert.equal(allowed("", "googlebot", "/any"), true);
});

test("Disallow: / for * blocks everyone", () => {
  const txt = "User-agent: *\nDisallow: /";
  assert.equal(allowed(txt, "googlebot", "/page"), false);
  assert.equal(allowed(txt, "bingbot", "/"), false);
});

test("empty Disallow allows everything", () => {
  assert.equal(allowed("User-agent: *\nDisallow:", "googlebot", "/page"), true);
});

test("specific user-agent group overrides *", () => {
  const txt = "User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nAllow: /";
  assert.equal(allowed(txt, "googlebot", "/page"), true);
  assert.equal(allowed(txt, "bingbot", "/page"), false);
});

test("several user-agents can share one group", () => {
  const txt = "User-agent: googlebot\nUser-agent: bingbot\nDisallow: /private";
  assert.equal(allowed(txt, "googlebot", "/private/a"), false);
  assert.equal(allowed(txt, "bingbot", "/private/a"), false);
  assert.equal(allowed(txt, "googlebot", "/public"), true);
});

test("longest matching rule wins, Allow wins a tie", () => {
  const txt = "User-agent: *\nDisallow: /folder\nAllow: /folder/page";
  assert.equal(allowed(txt, "googlebot", "/folder/page"), true);
  assert.equal(allowed(txt, "googlebot", "/folder/other"), false);

  const tie = "User-agent: *\nDisallow: /same\nAllow: /same";
  assert.equal(allowed(tie, "googlebot", "/same"), true);
});

test("* wildcard and $ end anchor", () => {
  const txt = "User-agent: *\nDisallow: /*.pdf$";
  assert.equal(allowed(txt, "googlebot", "/docs/file.pdf"), false);
  assert.equal(allowed(txt, "googlebot", "/docs/file.pdf?x=1"), true);
  assert.equal(allowed(txt, "googlebot", "/docs/file.html"), true);
});

test("paths are case-sensitive and comments are ignored", () => {
  const txt = "User-agent: * # everyone\nDisallow: /Private # secret";
  assert.equal(allowed(txt, "googlebot", "/Private/x"), false);
  assert.equal(allowed(txt, "googlebot", "/private/x"), true);
});

test("sitemap lines do not split a group", () => {
  const txt = "User-agent: googlebot\nSitemap: https://example.com/sitemap.xml\nUser-agent: bingbot\nDisallow: /x";
  assert.equal(allowed(txt, "googlebot", "/x"), false);
  assert.equal(allowed(txt, "bingbot", "/x"), false);
});

test("blocked result names the rule", () => {
  const r = isAllowed(parseRobots("User-agent: *\nDisallow: /admin"), "googlebot", "/admin/login");
  assert.deepEqual(r, { allowed: false, rule: "Disallow: /admin" });
});
