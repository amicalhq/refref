import type { ReactNode } from "react";

/**
 * A settings row: label and help on the left, the control on the right.
 * With `id`, the label is `${id}-label` and the help `${id}-help`, so a
 * control can point `aria-labelledby` and `aria-describedby` at them.
 * `htmlFor` names one field; a group of controls has no `htmlFor` and names
 * itself with `aria-labelledby`.
 */
export function SettingsRow({
  id,
  label,
  help,
  htmlFor,
  children,
}: {
  id?: string;
  label: string;
  help: ReactNode;
  htmlFor?: string;
  children: ReactNode;
}) {
  const labelId = id && `${id}-label`;
  const labelClass = "text-[13px] font-medium";
  return (
    <div className="grid grid-cols-1 gap-2 px-4 py-4 md:grid-cols-[14rem_minmax(0,1fr)] md:gap-6">
      <div className="space-y-0.5">
        {htmlFor ? (
          <label id={labelId} htmlFor={htmlFor} className={labelClass}>
            {label}
          </label>
        ) : (
          <div id={labelId} className={labelClass}>
            {label}
          </div>
        )}
        <p
          id={id && `${id}-help`}
          className="text-muted-foreground text-[12px] leading-snug"
        >
          {help}
        </p>
      </div>
      <div className="min-w-0 self-center">{children}</div>
    </div>
  );
}
