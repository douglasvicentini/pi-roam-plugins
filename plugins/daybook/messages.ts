// Every text a person reads.

import { daybookPlugin } from "./plugin.ts";

export const messages = daybookPlugin.messages({
	en: {
		today: "Today",
		openToday: "Open today",
		close: "Close",
		goals: "Goals",
		goalsDone: (done: number, all: number) => `${String(done)} of ${String(all)} done`,
		noGoals: "No goals yet. What do you want to get done today?",
		writeGoal: "Write a goal for today",
		addGoal: "Add goal",
		full: "Today already has 3 goals",
		adding: "Adding",
		pickSwap: "Pick the one to swap out. It goes back to your Desk as a todo.",
		pickSwapNoDesk: "Pick the one to swap out. Without the Desk it is dropped.",
		swap: "Swap it to the Desk",
		swapDrop: "Swap it out",
		keepThree: "Keep my 3",
		finish: (goal: string) => `Done: ${goal}`,
		more: (goal: string) => `More for ${goal}`,
		edit: "Edit",
		save: "Save",
		cancel: "Cancel",
		remove: "Remove",
		journal: "Journal",
		writeLine: "Add a line to today's journal",
		addLine: "Add line",
		lines: (count: number) => (count === 1 ? "1 line" : `${String(count)} lines`),
	},
});
