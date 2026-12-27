import { Icon } from "./Icon";

/**
 * The Close button at the end of a dialog's or a menu sheet's title. In a sheet it sits clear of
 * the grabber's strip, focus ring included.
 */
export function ModalClose({ onClose }: { onClose: () => void }) {
  return (
    <button
      type="button"
      onClick={onClose}
      aria-label="Close"
      className="-mt-2 -mr-2 grid size-11 shrink-0 place-items-center rounded-pill text-muted transition-colors hover:bg-hover hover:text-ink active:bg-press app:mt-1"
    >
      <Icon name="close" />
    </button>
  );
}
