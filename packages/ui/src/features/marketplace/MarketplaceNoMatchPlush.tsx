import { Search } from "@crewbot/ui";

/**
 * Clean G8 linear-icon empty state graphic for Marketplace no-match / empty states (replaces legacy mascot).
 */
export function MarketplaceNoMatchPlush() {
  return (
    <span class="marketplace-empty-icon" aria-hidden="true">
      <Search size={32} />
    </span>
  );
}
