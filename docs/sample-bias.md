# Sample bias in first-click results

ClickQuest shows what the people who opened your link clicked first on one still image. That is
useful evidence, but it is not a measurement of all your users. This page lists the main ways a
sample can mislead you, what ClickQuest already does about each, and what you can do.

## Short version

- Treat results as **qualitative signals**: where people looked first and whether a cluster of misses
  points at something that looks like the answer.
- With fewer than about 20 responses, read the heatmap as a set of individual clicks, not as
  percentages. A single person changes a 10-response success rate by 10 points.
- Report the sample with the result: who was invited, how many answered, which devices and when.
- Do not present a success rate as a prediction of conversions, revenue or task completion in the
  live product. ClickQuest's feedback text never makes these claims, and your summary should not
  either.

## Sources of bias

| Source | What happens | What ClickQuest does | What you can do |
| --- | --- | --- | --- |
| **Who gets the link** | People reached through your own channels, such as colleagues, followers or existing customers, already know your product or your conventions. | Nothing automatic. The share link is public and anonymous. | Invite people who match the audience for the screen. Say in your report where the link was posted. |
| **Self-selection** | People who choose to answer tend to be more curious, more confident or more experienced with technology. People who give up do not show up at all. | Only completed clicks are stored. Abandoned visits are not counted or tracked. | Read the success rate as "of the people who answered". If you can, compare the number of answers with the number of people invited. |
| **Small samples** | Percentages from a few responses swing widely, and clusters can appear by chance. | Shows the actual count next to every number and an empty state instead of zeros. The feedback text includes a note on the sample size and on the fact that respondents chose to answer. | Wait for more responses before you decide. Look at the dots (**Show each click**) as well as the heatmap. |
| **Device and screen size** | A screenshot of a desktop layout seen on a phone is tiny, and a phone layout seen on a monitor is huge. Touch is less precise than a mouse. | Clicks are normalized to the displayed image, so positions are comparable across sizes. The device used is not recorded. | Use a screenshot made for the device you care about, and say so in the task or invitation. Run separate challenges for phone and desktop layouts. |
| **Static screenshot** | There is no hover, scrolling, loading state, real data or surrounding flow. People cannot explore before they choose. | The task asks for the first click only, which is the part a still image can test. | Make sure the target is visible without scrolling. Do not draw conclusions about navigation that needs more than one step. |
| **Task wording** | Words in the task that match a label on screen lead people straight to it. Vague tasks lead to scattered clicks. | Shows the task exactly as written to every participant. | Describe the goal, not the label. For example, write "Find where to change the delivery address", not "Click Edit address". |
| **Target drawn by the creator** | The success rate depends on how large you draw the target. A generous box hides near misses, and a tight box counts reasonable clicks as misses. | Separates near misses ("just to the left of the target") from distant ones in the feedback. Shows the target outline on the heatmap. | Draw the target around the whole clickable area of the real control, and no larger. |
| **One response per browser, not per person** | Someone can answer again from another browser or after clearing cookies. Several people on one network can be limited together. | One response per browser cookie. A best-effort cap of 20 responses per network address per challenge. A hard cap of 500 responses. Repeat answers return the first result and are not stored. | For a closed study, send the link only to your participant list and compare the response count with it. |
| **Time to first click** | Time is measured from when the screenshot finishes loading to the click. It includes reading the task again, distractions and slow devices. Times over 10 minutes are stored as 10 minutes. | Reports the **median**, which a few very slow answers do not move much. | Compare times between versions of the same screen. Do not treat them as absolute task times. |
| **Learning across versions** | People who answered version A find the target faster in version B. | Each challenge has its own link and no shared participant identity. | Send each version to a different group of people. |
| **Demo data** | The heatmap on the demo page (`/`) is generated sample data for an invented invoice screen. | Labeled "Demo challenge" and "31 sample clicks + your blue marker". Demo clicks are never mixed with real responses. | Never quote demo numbers as results. |

## Reporting a result fairly

A useful summary includes:

1. The task, exactly as participants saw it, and the screenshot with the target outlined.
2. The number of responses, and where and when the link was shared.
3. The success rate and median time, labeled with the sample size, for example "7 of 12 (58%)".
4. The heatmap or dots, and a description of any miss cluster.
5. What you plan to change and how you will check it, such as a new challenge with a new group.

The exported results image and the feedback text include the response count. Keep it when you crop
or quote them.
