import { Icon } from "../ui/Icon";

interface FieldButtonProps {
  label: string;
  testId?: string;
  onPress: () => void;
}

/** The 44px icon button at a search field's right end: clear, or close on phones. */
export function FieldButton({ label, testId, onPress }: FieldButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      data-testid={testId}
      // Keep focus in the field, so open results stay open and phones keep their keyboard.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onPress}
      className="absolute top-0 right-0 grid size-11 place-items-center rounded-field text-muted transition-colors hover:text-ink active:text-ink"
    >
      <Icon name="close" className="size-4" />
    </button>
  );
}
