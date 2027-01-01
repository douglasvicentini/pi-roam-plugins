# Daybook

Start each day with up to three goals drafted from what waits on you, and close it by keeping what you learned in
workstream memory, Nebula and a journal.

## What it adds

- **Today**, under the Desk in the coding app's sidebar and as **Open today** in ⌘K: the day's goals, what waits on
  you, and the journal. One Day spans every profile you work in.
- **A Daybook session**: a private session at Global, made the first time a Day needs a model. Its model writes the
  morning draft and the evening harvest in the background, and its agent sends learnings to Nebula. Change its model
  there.
- **Agent tools** (`doug__daybook__tools__today`, `doug__daybook__tools__suggest`): agents read today's goals of this
  machine's owner and say one looks done. Nothing of the Day reaches a prompt. Switch them off per place in its
  Settings, under Agent tools.

## The morning

The first time you open Today on a new day, it gathers what waits on you:

- **Pull requests**, from `gh` on this machine, on every host it is signed in to: yours (checks failing, changes
  asked, approved) and those asking for your review. Only this machine's owner sees them, since `gh` is signed in as
  them.
- **Sessions** you touched since yesterday, failed ones first.
- **Inbox and plans**: requests waiting for your answer, Plan steps among them.
- **Desk** todos, with those coming back today first (needs the ADHD plugin).

The Daybook session drafts at most three goals from them, each with why it matters today. Leave out what you don't
want, then **Start the day**. Anything else becomes a goal with **Make it a goal**. A day holds three goals: a fourth
asks which open one goes back to your Desk.

## During the day

When a goal's source ends (its pull request merged, closed or reviewed by you, its Inbox request answered, its Desk
todo finished) the goal says **Looks done** with what happened. **Yes, done** ticks it; **Not yet** leaves it open and
the same reason isn't given again. Nothing is ticked for you. Ticking a goal that came from the Desk finishes that
todo too.

## Closing the day

**Close the day** reads the sessions you touched today (their agents' final answers, however busy a session was; it
says so when one couldn't be read) and the Daybook session names the day and proposes what is worth keeping, each
where it belongs:

- **Memory**: the nearest workstream memory of the session it came from (needs Profiles and Workstreams). It is
  added at the end, once even if you close the day on two devices, and what anyone wrote there meanwhile stays.
- **Nebula**: sent by the Daybook session's agent with Nebula's tools when you press **Send to Nebula**; what came of
  each shows on the Day, and one that failed or got no answer can be sent again.
- **Journal**: a line in the Day's journal.

Keep or leave each, and choose what becomes of each goal not done: back the next workday, on the Desk, or dropped.
After your end of day (18:00) Today asks to close it and its sidebar row shows a dot; a day you didn't close is
offered the next workday (Friday's on Monday).

## The journal

**Journal** on Today (**Your week** on Fridays): a heatmap of your workdays, shaded by goals hit and learnings kept,
this week wrapped up with **Copy as weekly update**, and every Day by its title.

## Install

Add the plugin from the folder `plugins/daybook` of this repository.
