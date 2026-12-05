import type { ClientBrand } from "@/lib/share/types";
import { BrandLockup } from "./BrandLockup";

interface FolderTopBarProps {
  token: string;
  brand: ClientBrand;
}

/**
 * A folder link's top bar (U32): the review viewer's guest chrome, with whose review it is and
 * the company's accent rule, and no actions (each project has its own).
 */
export function FolderTopBar({ token, brand }: FolderTopBarProps) {
  return (
    <header className="relative flex items-center gap-3 rounded-panel bg-panel p-2">
      {brand.color !== null ? (
        <span
          aria-hidden="true"
          data-testid="accent-rule"
          className="pointer-events-none absolute inset-x-6 top-0 h-1 rounded-b-pill bg-guest-accent dark:bg-guest-accent-dark"
        />
      ) : null}
      <BrandLockup token={token} brand={brand} />
    </header>
  );
}
