import { CommandBlock } from "./CommandBlock";

export function InstallT3Commands({
  command,
  className = "",
}: {
  readonly command: string;
  readonly className?: string;
}) {
  return <CommandBlock className={className} command={command.replace(/^t3\b/, "mcode")} />;
}
