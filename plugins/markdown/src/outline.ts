// A document's outline: its ATX headings (`#` to `######`) in order, each with its level, its words and where its line
// starts; fenced code is skipped, so a `#` comment in a code block is no heading.

export type Heading = { readonly level: number; readonly text: string; readonly from: number };

export function headingsOf(markdown: string): Heading[] {
	const headings: Heading[] = [];
	let fence: string | undefined;
	let at = 0;
	for (const line of markdown.split("\n")) {
		const opened = /^ {0,3}(`{3,}|~{3,})/.exec(line);
		if (opened) {
			const marker = opened[1]!;
			if (fence === undefined) fence = marker;
			else if (marker[0] === fence[0] && marker.length >= fence.length) fence = undefined;
		} else if (fence === undefined) {
			const heading = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(line);
			if (heading) headings.push({ level: heading[1]!.length, text: (heading[2] ?? "").trim(), from: at });
		}
		at += line.length + 1;
	}
	return headings;
}

/** The heading whose section holds `position`: the last that starts at or before it. */
export function currentHeading(headings: readonly Heading[], position: number): Heading | undefined {
	let current: Heading | undefined;
	for (const heading of headings) {
		if (heading.from > position) break;
		current = heading;
	}
	return current;
}
