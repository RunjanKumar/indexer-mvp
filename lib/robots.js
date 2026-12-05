// robots.txt parsing and matching, following Google's rules:
// - the most specific user-agent group wins (e.g. "googlebot" over "*"),
//   and groups for the same agent are merged
// - among matching rules the longest path wins; on a tie, Allow wins
// - "*" matches any characters, a trailing "$" anchors the end
// - paths are case-sensitive

export function parseRobots(text) {
  const groups = [];
  let current = null;
  let lastWasAgent = false;

  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    const colon = line.indexOf(":");
    if (colon === -1) continue;

    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if (field === "allow" || field === "disallow") {
      if (current) current.rules.push({ type: field, path: value });
      lastWasAgent = false;
    }
    // Other fields (sitemap, crawl-delay, ...) neither add rules nor end a group.
  }
  return groups;
}

function ruleToRegex(rulePath) {
  const anchored = rulePath.endsWith("$");
  const body = anchored ? rulePath.slice(0, -1) : rulePath;
  const pattern = body
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${pattern}${anchored ? "$" : ""}`);
}

// Returns { allowed, rule } for a crawler token such as "googlebot".
export function isAllowed(groups, userAgent, pathWithQuery) {
  const agent = userAgent.toLowerCase();
  let matched = groups.filter((g) => g.agents.includes(agent));
  if (!matched.length) matched = groups.filter((g) => g.agents.includes("*"));

  let best = null;
  for (const group of matched) {
    for (const rule of group.rules) {
      if (!rule.path) continue; // "Disallow:" with no path allows everything
      if (!ruleToRegex(rule.path).test(pathWithQuery)) continue;
      const len = rule.path.length;
      if (!best || len > best.len || (len === best.len && rule.type === "allow")) {
        best = { ...rule, len };
      }
    }
  }

  if (!best) return { allowed: true, rule: null };
  const label = best.type === "allow" ? "Allow" : "Disallow";
  return { allowed: best.type === "allow", rule: `${label}: ${best.path}` };
}

