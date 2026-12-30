import type { Account } from "@shared/types";
import { signOf } from "../choices";
import { useView } from "../state";

/** Tells the accounts of one agent apart at a glance; the name stands beside it. */
export function AccountSign({ account }: { account: Account }) {
  const accounts = useView((view) => view.app?.accounts);
  const { letters, color } = signOf(account, accounts ?? [account]);
  return (
    <svg className="account-sign" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="12" fill={color} />
      <text className="account-sign__letters" x="12" y="16.5" textAnchor="middle">
        {letters}
      </text>
    </svg>
  );
}
