import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { netWorth, wealthGroup } from "@/lib/accountTypes";
import { getAccounts, type AccountWithBalance } from "@/lib/queries";
import { snapshotBalances, wealthHistory } from "@/lib/wealth";
import { formatDate, formatMonth, todayISO } from "@/lib/dates";
import { ACCOUNT_TYPE_LABEL } from "@/lib/defaults";
import { formatMoney } from "@/lib/money";
import { AccountButton } from "@/components/AccountDialog";
import { Empty, Money, PageHeader } from "@/components/ui";

export const metadata = { title: "Patrimônio" };

function Tile({ label, cents, note, signed = false }: { label: string; cents: number; note: string; signed?: boolean }) {
  return (
    <div className="card">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-xl font-semibold sm:text-2xl"><Money cents={cents} signed={signed} /></p>
      <p className="mt-1 text-xs text-muted">{note}</p>
    </div>
  );
}

function Group({
  title, total, items, empty, children,
}: {
  title: string;
  total: number;
  items: AccountWithBalance[];
  empty: string;
  children?: React.ReactNode;
}) {
  return (
    <section className="mt-6">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="h2">{title}</h2>
        <div className="flex items-center gap-3">
          <Money cents={total} className="text-sm font-semibold" />
          {children}
        </div>
      </div>
      {items.length === 0 ? (
        <Empty>{empty}</Empty>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
          {items.map((a) => (
            <li key={a.id} className="flex items-center gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{a.name}</p>
                <p className="text-xs text-muted">
                  {ACCOUNT_TYPE_LABEL[a.type]}
                  {a.pluggyAccountId && " · atualizado pelo banco"}
                  {a.rateLabel && ` · ${a.rateLabel}`}
                  {a.installmentsLeft ? ` · faltam ${a.installmentsLeft} parcelas` : ""}
                  {a.endsOn && ` · até ${formatMonth(a.endsOn.slice(0, 7), true)}`}
                  {a.purchaseValue ? ` · comprado por ${formatMoney(a.purchaseValue)}${a.purchasedOn ? ` em ${formatDate(a.purchasedOn)}` : ""}` : ""}
                  {a.valuedOn && !a.pluggyAccountId && ` · valor estimado em ${formatDate(a.valuedOn)}`}
                  {a.warrantyUntil && (a.warrantyUntil >= todayISO() ? ` · garantia até ${formatDate(a.warrantyUntil)}` : " · garantia vencida")}
                </p>
              </div>
              <Money cents={Math.abs(a.balance)} className="text-sm font-semibold" />
              {a.type === "credit_card" ? (
                <Link href={`/contas/${a.id}`} className="btn btn-sm">Faturas</Link>
              ) : wealthGroup(a.type) === "cash" ? (
                <Link href={`/lancamentos?conta=${a.id}`} className="btn btn-sm">Extrato</Link>
              ) : (
                <AccountButton className="btn btn-sm" initial={a}>Editar</AccountButton>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default async function WealthPage() {
  const user = await requireUser();
  const hid = user.householdId;
  await snapshotBalances(hid);
  const [all, history] = await Promise.all([getAccounts(hid), wealthHistory(hid, 12)]);
  const accounts = all.filter((a) => !a.archived);
  const now = netWorth(accounts);
  const owed = accounts.filter((a) => a.balance < 0);
  const positive = accounts.filter((a) => a.balance >= 0);
  const of = (group: string) => positive.filter((a) => wealthGroup(a.type) === group || (group === "cash" && wealthGroup(a.type) === "debt"));
  const previous = history.length > 1 ? history[history.length - 2] : null;
  const change = previous ? now.net - previous.net : 0;
  const hasAssets = accounts.some((a) => a.type === "asset");
  const costly = owed.filter((a) => a.rateBps).sort((a, b) => b.rateBps! - a.rateBps!)[0];
  const yielding = accounts.filter((a) => a.type === "investment" && a.rateLabel && a.balance > 0).sort((a, b) => b.balance - a.balance)[0];

  return (
    <>
      <PageHeader title="Patrimônio" />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Tile
          label="Patrimônio líquido"
          cents={now.net}
          signed
          note={previous && !previous.estimated ? `${change >= 0 ? "+" : "−"}${formatMoney(Math.abs(change))} desde o fim de ${formatMonth(previous.month, true)}` : "o que você tem menos o que deve"}
        />
        <Tile label="Disponível" cents={now.cash} note="contas, poupança e dinheiro" />
        <Tile label="Investido e bens" cents={now.invested + now.assets} note={`${formatMoney(now.invested)} investido · ${formatMoney(now.assets)} em bens`} />
        <Tile label="Dívidas" cents={now.debts} note="financiamentos, empréstimos e cartões" />
      </div>

      {!hasAssets && (
        <p className="mt-3 rounded-xl border border-border bg-surface-2 p-3 text-sm">
          Para o patrimônio ficar completo, cadastre seus bens (imóvel, veículo) com o valor estimado. Sem eles, um
          financiamento aparece só como dívida, sem o bem que ele comprou.
        </p>
      )}

      <Group title="Disponível" total={now.cash} items={of("cash")} empty="Nenhuma conta cadastrada." />
      <Group title="Investido" total={now.invested} items={of("invested")} empty="Nenhum investimento. Os que o banco informa pelo Open Finance entram sozinhos; os demais você cadastra aqui.">
        <AccountButton className="btn btn-sm" initial={{ type: "investment" }}>+ Investimento</AccountButton>
      </Group>
      <Group title="Bens" total={now.assets} items={of("asset")} empty="Nenhum bem cadastrado. Inclua imóvel e veículos com o valor que você estima hoje.">
        <AccountButton className="btn btn-sm" initial={{ type: "asset" }}>+ Bem</AccountButton>
      </Group>
      <Group title="Dívidas" total={now.debts} items={owed} empty="Nenhuma dívida.">
        <AccountButton className="btn btn-sm" initial={{ type: "loan" }}>+ Dívida</AccountButton>
      </Group>
      {costly && (
        <p className="mt-3 rounded-xl border border-border bg-surface-2 p-3 text-sm">
          Sua dívida mais cara é <b>{costly.name}</b>: {costly.rateLabel}, com {formatMoney(-costly.balance)} em aberto
          {yielding ? <>. Seu maior investimento ({yielding.name}) rende {yielding.rateLabel}</> : ""}. Amortizar uma dívida
          equivale a um rendimento garantido igual à taxa dela; compare as duas taxas antes de decidir onde colocar a sobra do mês.
        </p>
      )}
      <p className="mt-2 text-xs text-muted">
        No cartão, a dívida inclui as parcelas futuras já compradas. Em financiamentos, é o saldo devedor informado pelo banco.
      </p>

      <section className="mt-8">
        <h2 className="h2 mb-2">Evolução nos últimos 12 meses</h2>
        <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
          <table className="w-full min-w-[34rem] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted">
                <th className="px-3 py-2 font-medium">Fim do mês</th>
                <th className="px-3 py-2 text-right font-medium">Patrimônio líquido</th>
                <th className="px-3 py-2 text-right font-medium">Variação</th>
                <th className="px-3 py-2 text-right font-medium">Você tem</th>
                <th className="px-3 py-2 text-right font-medium">Você deve</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {history.map((h, i) => {
                const delta = i > 0 ? h.net - history[i - 1].net : null;
                return (
                  <tr key={h.month}>
                    <td className="px-3 py-2">
                      {i === history.length - 1 ? "Hoje" : formatMonth(h.month, true)}
                      {h.estimated && <span className="text-muted"> *</span>}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold"><Money cents={h.net} signed /></td>
                    <td className="px-3 py-2 text-right">{delta === null ? "—" : <Money cents={delta} signed />}</td>
                    <td className="px-3 py-2 text-right"><Money cents={h.total} /></td>
                    <td className="px-3 py-2 text-right"><Money cents={h.debts} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {history.some((h) => h.estimated) && (
          <p className="mt-2 text-xs text-muted">
            * Estimativa: meses anteriores ao início do acompanhamento são reconstruídos pelos lançamentos. Bens e
            financiamentos aparecem com o valor de hoje, sem os juros e a valorização do período.
          </p>
        )}
      </section>
    </>
  );
}
