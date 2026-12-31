"use client";

export function BrandMark({
  className = "h-5 w-5",
  active = false,
}: {
  className?: string;
  active?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={`${className} ${active ? "animate-pulse" : ""}`}
    >
      <path
        d="M12 2.5C12.95 7.45 16.55 11.05 21.5 12C16.55 12.95 12.95 16.55 12 21.5C11.05 16.55 7.45 12.95 2.5 12C7.45 11.05 11.05 7.45 12 2.5Z"
        fill="currentColor"
      />
    </svg>
  );
}
