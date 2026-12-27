// Whether the tool somebody means comes first.
import { expect, test } from "vitest";
import type { Tool } from "../lib/gate";
import { search } from "../lib/search";

const lookup = (name: string, description: string): Tool => ({ name, description, hints: { readOnlyHint: true } });
const change = (name: string, description: string): Tool => ({ name, description, hints: { readOnlyHint: false } });
const tools = [
  change("cg_manage_article_keywords", "action='get' returns an article's keywords; 'add' and 'remove' change them."),
  lookup("cg_topic_suggestions", "Suggests article topics for a domain."),
  lookup("gsc_get_sites", "List the user's Google Search Console sites."),
  lookup("gsc_get_pages", "List pages of a GSC property with clicks and position."),
  lookup("gsc_get_page_keywords", "Keywords for one page of a GSC property."),
  lookup("krt_get_rankings", "Rankings for a rank-tracking project's tracked keywords."),
  change("krt_create_project", "Create a rank tracking project."),
  change("ppc_send_to_google_ads", "Publish approved campaigns to Google Ads."),
  lookup("ppc_get_campaign_location_targeting", "Where a Google Ads campaign shows."),
  lookup("ppc_list_campaigns", "List campaigns with budget and status."),
  change("ppc_set_remote_status", "Pause or enable one campaign in Google Ads."),
  lookup("gbp_list_reviews", "List Google Business Profile reviews."),
  lookup("gbp_get_location", "One location, with its hours."),
  lookup("listIssues", "Issues in a repository."),
];
const find = (...words: string[]) => {
  const { matches, ...rest } = search(tools.map((tool) => ({ tool, appName: "acme Acme" })), words, 5);
  return { ...rest, names: matches.map(({ tool }) => tool.name) };
};

test.each([
  ["rank tracker", "krt_get_rankings"], // "tracker" is "tracking", and a lookup comes first
  ["pause a campaign", "ppc_set_remote_status"],
  ["business profile location", "gbp_get_location"], // what the initials stand for, from another tool
  ["search console clicks", "gsc_get_pages"],
  ["issue", "listIssues"],
  ["KRT_GET_RANKINGS", "krt_get_rankings"],
])("%s", (words, first) => {
  expect(find(...words.split(" ")).names[0]).toBe(first);
});

test("a tool is found by what the ones named like it are about", () => {
  expect(find("google", "ads", "campaigns").names).toContain("ppc_list_campaigns"); // its own text never says Google Ads
});

test("words that no tool has are named, and nonsense finds nothing", () => {
  expect(find("slashy", "reviews")).toMatchObject({ unknown: ["slashy"], names: ["gbp_list_reviews"] });
  expect(find("slashy")).toEqual({ unknown: ["slashy"], names: [], total: 0 });
  expect(find("the", "of")).toMatchObject({ names: [] });
});

test("an accent written in two ways is one word, and apps don't lend each other their words", () => {
  const tool = (name: string, description: string) => ({ tool: lookup(name, description), appName: name.slice(-3) });
  const cafe = [tool("list_one", "Every caf\u00e9 in town.")];
  expect(search(cafe, ["cafe\u0301"], 5).total).toBe(1);
  const deals = [1, 2, 3].map((n) => tool(`crm_deal_${n}_aaa`, "Invoices."));
  const other = [1, 2, 3].map((n) => tool(`crm_note_${n}_bbb`, "Notes."));
  expect(search([...deals, ...other], ["invoices"], 9).total).toBe(3);
});
