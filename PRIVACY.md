# Decision Tripwire: Privacy Policy

_Last updated: 30 November 2026_

Decision Tripwire is an Atlassian Forge app for Confluence and Jira. It runs entirely on
Atlassian's Forge platform. There is no external server, and no data is sent outside Atlassian.

## What the app stores

The data lives in the app's Forge storage, inside your Atlassian site's data residency:

- **Decisions you record**: title, decision text, rationale, tripwire definitions (metric keys,
  JQL, issue keys and field ids, revisit dates), the values observed for them, trip evidence,
  review notes, and the Jira issue keys you link.
- **Atlassian account ids**: the decision owner, who created the decision, and who started a
  review, reaffirmed or revised it. These are the only personal data the app stores. It does not
  store names, emails or avatars, which are shown live by Atlassian.
- **A metric endpoint secret**, kept in Forge secret storage.

## What the app reads

As the viewing user (so Atlassian's permissions apply): Confluence pages that hold a decision,
the Jira issues linked to it, and Teamwork Graph goals and page contributors related to it.
On a schedule, as the app: the JQL counts and issue fields you set as tripwires.

## What the app writes

One comment on each Jira work item linked to a decision when that decision trips.

## AI

The app calls no AI model itself. If you use the Rovo agent or the MCP tools, Atlassian Rovo
reads the app's answers under Atlassian's own terms.

## Retention and deletion

- Data stays until the decision is removed or the app is uninstalled. Uninstalling the app
  deletes its Forge storage.
- Once a day the app asks Atlassian which stored account ids belong to closed accounts, using
  the Forge personal data reporting API. It replaces those ids with "Former user".

## Contact

Questions or deletion requests: adityakatpara8@gmail.com
