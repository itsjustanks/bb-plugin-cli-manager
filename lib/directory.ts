/**
 * Well-known apps a user can pick by name. Each address was tried on 2026-12-25:
 * the app let a new client register and sent it on to its own sign-in.
 */
export interface DirectoryApp {
  id: string;
  name: string;
  url: string;
  /** What it holds, in a few words. */
  about: string;
  /** A first request that only looks something up. */
  example: string;
}

export const DIRECTORY: readonly DirectoryApp[] = [
  { id: "notion", name: "Notion", url: "https://mcp.notion.com/mcp", about: "Docs, notes and databases", example: "Find my most recent Notion pages and sum them up." },
  { id: "linear", name: "Linear", url: "https://mcp.linear.app/mcp", about: "Issues and projects", example: "List my open Linear issues, the most urgent first." },
  { id: "atlassian", name: "Jira and Confluence", url: "https://mcp.atlassian.com/v1/mcp", about: "Tickets and team pages", example: "List my open Jira tickets." },
  { id: "airtable", name: "Airtable", url: "https://mcp.airtable.com/mcp", about: "Tables and records", example: "List my Airtable bases and what each one holds." },
  { id: "attio", name: "Attio", url: "https://mcp.attio.com/mcp", about: "Customers and deals", example: "Show the newest people in Attio." },
  { id: "stripe", name: "Stripe", url: "https://mcp.stripe.com", about: "Payments and customers", example: "Show my latest Stripe payments." },
  { id: "calendly", name: "Calendly", url: "https://mcp.calendly.com", about: "Bookings and event types", example: "What is booked in Calendly this week?" },
  { id: "monday", name: "monday.com", url: "https://mcp.monday.com/mcp", about: "Boards and team work", example: "List my monday.com boards." },
  { id: "clickup", name: "ClickUp", url: "https://mcp.clickup.com/mcp", about: "Tasks and docs", example: "List my ClickUp tasks due this week." },
  { id: "todoist", name: "Todoist", url: "https://ai.todoist.net/mcp", about: "To-do lists", example: "What is due today in Todoist?" },
  { id: "miro", name: "Miro", url: "https://mcp.miro.com/", about: "Whiteboards", example: "Sum up my latest Miro board." },
  { id: "paypal", name: "PayPal", url: "https://mcp.paypal.com/mcp", about: "Payments and invoices", example: "List my latest PayPal invoices." },
  { id: "granola", name: "Granola", url: "https://mcp.granola.ai/mcp", about: "Meeting notes", example: "Sum up my last three meetings in Granola." },
  { id: "fireflies", name: "Fireflies", url: "https://api.fireflies.ai/mcp", about: "Meeting recordings and transcripts", example: "Sum up my last meeting in Fireflies." },
  { id: "klaviyo", name: "Klaviyo", url: "https://mcp.klaviyo.com/mcp", about: "Email and text marketing", example: "How did my last Klaviyo campaign do?" },
  { id: "zapier", name: "Zapier", url: "https://mcp.zapier.com/api/v1/connect", about: "Actions in thousands of other apps", example: "Which Zapier actions can you use?" },
  { id: "webflow", name: "Webflow", url: "https://mcp.webflow.com/mcp", about: "Websites and their content", example: "List my Webflow sites." },
  { id: "wix", name: "Wix", url: "https://mcp.wix.com/mcp", about: "Websites and online stores", example: "List my Wix sites." },
  { id: "posthog", name: "PostHog", url: "https://mcp.posthog.com/mcp", about: "Product analytics", example: "How many people used my product this week, from PostHog?" },
  { id: "sentry", name: "Sentry", url: "https://mcp.sentry.dev/mcp", about: "Errors in your software", example: "Which Sentry errors are new this week?" },
  { id: "supabase", name: "Supabase", url: "https://mcp.supabase.com/mcp", about: "Databases and logins", example: "List my Supabase projects." },
  { id: "neon", name: "Neon", url: "https://mcp.neon.tech/mcp", about: "Postgres databases", example: "List my Neon projects." },
  { id: "cloudflare", name: "Cloudflare", url: "https://mcp.cloudflare.com/mcp", about: "Domains, sites and Workers", example: "List my Cloudflare domains." },
];

/** Apps people will look for that turned a new client away on the same day. They only let in the ones they approved. */
export const APPROVED_ONLY: readonly string[] = [
  "Asana",
  "Box",
  "Canva",
  "Dropbox",
  "Figma",
  "Gamma",
  "GitHub",
  "HubSpot",
  "Intercom",
  "Semrush",
  "Slack",
  "Square",
  "Vercel",
  "Xero",
];
