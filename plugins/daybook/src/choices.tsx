// One choice of a few, each with its label beside Elanor's radio: arrow keys move among them, one tab stop for all.
import { Radio } from "@earendil-works/elanor-react";
import { type ReactNode, useId } from "react";
import styles from "./today.module.css";

interface ChoicesProps<T extends string> {
	readonly label: string;
	readonly value: T | undefined;
	readonly choices: readonly { readonly value: T; readonly label: string }[];
	readonly onChange: (value: T) => void;
	readonly disabled?: boolean;
	/** In a row, as small choices beside what they are of. */
	readonly inline?: boolean;
}

export function Choices<T extends string>({
	label,
	value,
	choices,
	onChange,
	disabled = false,
	inline = false,
}: ChoicesProps<T>): ReactNode {
	const id = useId();

	return (
		<Radio.Group
			aria-label={label}
			className={`${styles["choices"] ?? ""} ${inline ? (styles["inline"] ?? "") : ""}`}
			disabled={disabled}
			onValueChange={(next) => {
				// Cast: the group holds only the values given.
				onChange(next as T);
			}}
			value={value ?? ""}
		>
			{choices.map((each) => (
				<label className={styles["choice"]} htmlFor={`${id}-${each.value}`} key={each.value}>
					<Radio.Root id={`${id}-${each.value}`} value={each.value}>
						<Radio.Indicator />
					</Radio.Root>
					<span>{each.label}</span>
				</label>
			))}
		</Radio.Group>
	);
}
