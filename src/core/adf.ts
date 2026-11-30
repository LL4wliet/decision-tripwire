import { tripSentence } from './evidence';
import { Decision, Trip } from './types';

// Atlassian Document Format builders for the Jira comment posted when a decision trips.
// Deliberately minimal: title, evidence sentence, link. No rationale (the issue's audience
// may differ from the decision page's audience).

type Node = Record<string, unknown>;

const text = (t: string, marks?: Node[]): Node => (marks ? { type: 'text', text: t, marks } : { type: 'text', text: t });

export const TRIP_MARKER = 'decision-tripwire trip';

export function tripCommentAdf(d: Decision, trip: Trip, pageUrl: string | undefined): Node {
  const title = pageUrl ? text(d.title, [{ type: 'link', attrs: { href: pageUrl } }]) : text(d.title, [{ type: 'strong' }]);
  return {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'panel',
        attrs: { panelType: 'warning' },
        content: [
          {
            type: 'paragraph',
            content: [
              text('A decision this work relies on has tripped: ', [{ type: 'strong' }]),
              title,
            ],
          },
          { type: 'paragraph', content: [text(trip.sentence ?? tripSentence(trip, d.issueKeys))] },
          {
            type: 'paragraph',
            content: [
              { type: 'mention', attrs: { id: d.ownerAccountId } },
              text(' please reaffirm or revise this decision.'),
            ],
          },
        ],
      },
      {
        type: 'paragraph',
        content: [text(`${TRIP_MARKER} ${trip.tripId}`, [{ type: 'code' }])],
      },
    ],
  };
}

/** True when a Jira comment body (ADF) was posted for this trip, so retries skip it. */
export function adfHasTripMarker(body: unknown, tripId: string): boolean {
  return JSON.stringify(body ?? '').includes(`${TRIP_MARKER} ${tripId}`);
}
