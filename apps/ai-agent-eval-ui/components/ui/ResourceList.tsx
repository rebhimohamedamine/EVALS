import * as React from "react";

import { Button } from "@/components/ui/button";

type ResourceListProps = {
  title: string;
  items: string[];
  actionLabel?: string;
  onActionClick?: () => void;
};

export function ResourceList({
  title,
  items,
  actionLabel,
  onActionClick,
}: ResourceListProps) {
  return (
    <article className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm transition-shadow hover:shadow-md">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
        {actionLabel ? (
          <Button variant="ghost" size="sm" onClick={onActionClick}>
            {actionLabel}
          </Button>
        ) : null}
      </div>

      <ul className="mt-3 space-y-2">
        {items.map((item) => (
          <li
            key={item}
            className="rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700"
          >
            {item}
          </li>
        ))}
      </ul>
    </article>
  );
}
