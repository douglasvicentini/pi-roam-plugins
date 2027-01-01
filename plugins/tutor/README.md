# Tutor

Guided learning inside Pi Roam sessions: measure where your understanding currently ends, build a minimal dependency map from there to your goal, and learn one reasoning step at a time with graded check cards.

## How it works

1. **Probe.** Start a lesson in any session: type `/tutor`, press **Start a lesson in chat** in the Tutor side pane, or ask the agent. Tutor asks short diagnostic questions to bracket what you reliably hold and where your reasoning runs out, without teaching yet.
2. **Plan.** Once probing concludes, Tutor authors a minimal Mermaid dependency graph from your foundations to your goal and shows it live in the **Tutor** side pane.
3. **Teach.** Each reasoning step ends with an inline graded check card:
   - **Multiple choice** with deterministically shuffled options, answer keys hidden from view until you answer, a 0–100% confidence slider, an **I don't know** option, a **Think out loud** field, and an explanation revealed only after submission.
   - **Free recall** where you explain in your own words and the agent grades your reasoning strictly against its committed reference.
   - Teaching check cards start tucked behind a **Check your understanding** button so you can finish reading before seeing the question.

## Where it works

Tutor's agent tools are on in every session by default; a **Tutor** tools thing in a Workstream (or Global) switches them off there. Each session keeps its own **Lesson** thing and its live **Tutor** plan pane beside the chat.
