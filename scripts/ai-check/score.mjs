// Crude keyword scoring. It cannot judge meaning, so a human reads every flagged item (REVIEW_RULES.md).
export function score(result, facts) {
  const text = result.text ?? "";
  const links = result.links ?? [];
  const brand = new RegExp(facts.brandPattern, "i").test(text);
  const domainText = new RegExp(facts.domainPattern, "i").test(text);
  const domainLink = links.some((l) => new RegExp(facts.domainPattern, "i").test(l.url ?? ""));
  const factsHit = facts.facts.filter((f) => new RegExp(f.pattern, "i").test(text)).map((f) => f.id);
  // Wrong facts only count in a sentence (or table row) that names us, so a $139.99 bottle or a brand called
  // Gente de Mezcal elsewhere in a shopping answer is not flagged. (2026-12-14: all 8 baseline flags were like that.)
  const brandRe = new RegExp(facts.brandPattern, "i");
  const aboutUs = text.split(/(?<=[.!?])\s+|\n+/).filter((seg) => brandRe.test(seg));
  const wrong = facts.wrongPatterns.filter((f) => aboutUs.some((seg) => new RegExp(f.pattern, "i").test(seg))).map((f) => f.id);
  const competitors = facts.competitors.filter((c) => text.toLowerCase().includes(c.toLowerCase()));
  return { empty: text.trim().length === 0, mentioned: brand, domainLinked: domainLink, domainInText: domainText, factsHit, wrong, competitors };
}
