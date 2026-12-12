// The approval dialogs' one Allow button (docs/agent-interface.md, Approvals): a split button
// whose main part answers with the current choice and whose menu only changes it.
import { useRef } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { allowLabel, choiceLabel, type ApprovalChoice } from "@/lib/approval-choice";
import { cn } from "@/lib/utils";

// The current choice in the menu: the selected token, kept while the keyboard is on it, with a ring.
const CHECKED =
	"data-[state=checked]:bg-selected data-[state=checked]:text-selected-foreground data-[state=checked]:focus:bg-selected data-[state=checked]:focus:text-selected-foreground data-[state=checked]:focus:**:text-selected-foreground data-[state=checked]:focus:ring-2 data-[state=checked]:focus:ring-inset data-[state=checked]:focus:ring-ring/60";

/**
 * The one Allow button. With more than one choice it is a split button: the main part answers with
 * the current choice and says what it will do; the chevron opens a menu that only changes the
 * choice ("Allow once", then `heading` and the grant durations). With one choice, a plain button.
 * `large` is the change dialog's footer size: 38 px, and 46 px on a phone, with an upward chevron.
 */
export function AllowButton({ choices, choice, onChoose, onAllow, heading, destructive, autoFocus, changes, size, className }: { choices: ApprovalChoice[]; choice: ApprovalChoice; onChoose: (c: ApprovalChoice) => void; onAllow: () => void; heading: string; destructive?: boolean; autoFocus?: boolean; /** How many changes it allows at once. */ changes?: number; size?: "large"; className?: string }) {
	const main = useRef<HTMLButtonElement>(null);
	const variant = destructive ? "destructive" : "default";
	// Allowing a deletion is the strongest red on the dialog: solid, beyond Deny's tint.
	const solid = destructive ? "bg-destructive text-white hover:bg-destructive/85 dark:bg-destructive dark:hover:bg-destructive/85" : "";
	const label = allowLabel(choice, changes);
	const large = size === "large";
	const height = large && "h-[38px] px-3.5 text-sm phone:h-[46px] phone:text-[0.9375rem]";
	if (choices.length < 2)
		return (
			<Button ref={main} variant={variant} autoFocus={autoFocus} onClick={onAllow} className={cn(height, large && "rounded-[10px] phone:rounded-xl", solid, className)}>
				{label}
			</Button>
		);
	const durations = choices.filter((c) => c !== "once");
	return (
		<div role="group" aria-label="Allow" data-slot="split-button" className={cn("inline-flex max-w-full min-w-0 items-stretch", className)}>
			<Button ref={main} variant={variant} autoFocus={autoFocus} onClick={onAllow} className={cn("min-w-0 flex-1 rounded-r-none", height, large && "rounded-l-[10px] phone:rounded-l-xl", solid)}>
				<span className="truncate">{label}</span>
			</Button>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button variant={variant} size="icon" aria-label="Choose how long to allow" className={cn("group/chev rounded-l-none border-l", large ? "h-[38px] w-[34px] rounded-r-[10px] phone:h-[46px] phone:w-10 phone:rounded-r-xl" : "w-7", destructive ? cn(solid, "border-l-white/25") : "border-l-primary-foreground/25")}>
						{large ? (
							<ChevronUp className="size-4 transition-transform duration-200 ease-out group-data-[state=open]/chev:rotate-180 motion-reduce:transition-none" />
						) : (
							<ChevronDown className="size-3.5" />
						)}
					</Button>
				</DropdownMenuTrigger>
				{/* Back on the main part after choosing, so Enter answers with the new choice. */}
				<DropdownMenuContent align="end" className="w-64 max-w-[calc(100vw-2rem)]" onCloseAutoFocus={(e) => (e.preventDefault(), main.current?.focus())}>
					<DropdownMenuRadioGroup value={choice} onValueChange={(v) => onChoose(v as ApprovalChoice)}>
						{choices.includes("once") && (
							<>
								<DropdownMenuRadioItem value="once" className={CHECKED}>
									{choiceLabel("once")}
								</DropdownMenuRadioItem>
								<DropdownMenuSeparator />
							</>
						)}
						<DropdownMenuLabel className="break-words">{heading}</DropdownMenuLabel>
						{durations.map((d) => (
							<DropdownMenuRadioItem key={d} value={d} className={CHECKED}>
								{choiceLabel(d)}
							</DropdownMenuRadioItem>
						))}
					</DropdownMenuRadioGroup>
				</DropdownMenuContent>
			</DropdownMenu>
		</div>
	);
}
