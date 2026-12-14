import Link from "next/link";
import type { MonthView } from "@/lib/monthView";
import { addMonthsToMonth, formatDate, formatMonth } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { Money, Progress } from "@/components/ui";

const syncFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

const monthName = (m: string) => formatMonth(m).split(" ")[0].toLowerCase();

function Row({ label, cents, muted, strong, signed }: { label: React.ReactNode; cents: number; muted?: boolean; strong?: boolean; signed?: boolean }) {
  return (
    <li className={`flex justify-between gap-3 ${muted ? "text-muted" : ""} ${strong ? "border-t border-border pt-1 font-medium" : ""}`}>
      <span className="min-w-0 break-words">{label}</span>
      <Money cents={cents} signed={signed} className="shrink-0" />
    </li>
  );
}

function Panel({ title, value, note, children, tone, href }: {
  title: string; value: React.ReactNode; note?: React.ReactNode; children?: React.ReactNode; tone?: "primary";
  /** Tela onde estão os lançamentos que formam o valor. */
  href: string;
}) {
  return (
    <section className={`card flex flex-col ${tone === "primary" ? "ring-1 ring-primary/40" : ""}`}>
      <Link href={href} className="group -m-2 rounded-xl p-2 hover:bg-surface-2">
        <h2 className="flex items-center justify-between gap-2 text-xs text-muted">
          {title}
          <span aria-hidden className="text-base leading-none text-primary opacity-60 group-hover:opacity-100">›</span>
        </h2>
        <p className="mt-1 text-2xl font-semibold tabular-nums sm:text-3xl">{value}</p>
      </Link>
      {note && <div className="mt-1 text-xs text-muted">{note}</div>}
      {children && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-xs font-medium text-primary">Ver detalhes</summary>
          <div className="mt-2 space-y-3">{children}</div>
        </details>
      )}
    </section>
  );
}

const TAG: Record<"cadastrado" | "marcado" | "histórico", string> = {
  cadastrado: "conta fixa cadastrada",
  marcado: "marcado como fixo",
  histórico: "se repete todo mês",
};

/** "Seu mês": saldo de agora, previsão do fim do mês, custo do mês, custo fixo, parcelas e renda. */
export function MonthPanel({ v }: { v: MonthView & { lastSync: Date | null } }) {
  const prev = addMonthsToMonth(v.month, -1);
  const fixedCash = v.fixed.items.filter((f) => f.where === "conta").reduce((s, f) => s + f.amount, 0);
  const fixedCard = v.fixed.total - fixedCash;
  const fixedGap = v.income.fixedTotal - v.fixed.total;
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <Panel
        title="Saldo agora · todas as contas"
        href="/contas"
        tone="primary"
        value={<Money cents={v.balance.cash} signed={v.balance.cash < 0} />}
        note={
          <>
            {v.balance.accounts.length} conta{v.balance.accounts.length === 1 ? "" : "s"}
            {v.balance.invested > 0 && <> · + <b className="tabular-nums text-text">{formatMoney(v.balance.invested)}</b> investidos</>}
            <br />
            {v.lastSync ? <>Bancos atualizados em {syncFormat.format(v.lastSync)} · </> : null}
            <Link href="/contas" className="font-medium text-primary">atualizar</Link>
          </>
        }
      >
        <ul className="space-y-1">
          {v.balance.accounts.map((a) => <Row key={a.id} label={a.name} cents={a.balance} signed={a.balance < 0} />)}
          <Row label="Total nas contas" cents={v.balance.cash} strong />
          {v.balance.invested > 0 && <Row label="Com investimentos" cents={v.balance.cash + v.balance.invested} muted />}
        </ul>
      </Panel>

      <Panel
        title={`Previsto para o fim de ${monthName(v.month)}`}
        href={`/contas-do-mes?m=${v.month}`}
        value={<Money cents={v.forecast} signed />}
        note={
          <>
            saldo agora <b className="tabular-nums text-text">{formatMoney(v.balance.cash)}</b> + a receber{" "}
            <b className="tabular-nums text-income">{formatMoney(v.income.toReceive)}</b> − a pagar{" "}
            <b className="tabular-nums text-expense">{formatMoney(v.cost.left)}</b>
          </>
        }
      >
        <ul className="space-y-1">
          <Row label="Saldo agora" cents={v.balance.cash} />
          {v.income.toReceiveList.map((t) => (
            <Row key={t.id} label={<>+ {t.description} · {formatDate(t.date)}</>} cents={t.amount} muted />
          ))}
          {v.cost.invoices.filter((x) => x.left > 0).map((x) => (
            <Row key={x.card} label={<>− Fatura {x.card} · vence {formatDate(x.dueDate)}</>} cents={x.left} muted />
          ))}
          {v.cost.pendingBills.map((t) => (
            <Row key={t.id} label={<>− {t.description} · {formatDate(t.date)}</>} cents={t.amount} muted />
          ))}
          {v.cost.expected.map((e) => (
            <Row key={e.label} label={<>− {e.label} · previsto {formatDate(e.date)}</>} cents={e.amount} muted />
          ))}
          <Row label="Previsto no fim do mês" cents={v.forecast} strong signed />
        </ul>
        <p className="text-xs text-muted">
          “Previsto” são pagamentos que aparecem todo mês no extrato e ainda não caíram neste mês. Gastos novos do dia a dia
          não entram, então gaste olhando esse valor.
        </p>
      </Panel>

      <Panel
        title={`Custo de ${monthName(v.month)} · o que sai das contas`}
        href={`/lancamentos?m=${v.month}&custo=1`}
        value={<Money cents={v.cost.total} />}
        note={
          <>
            <div className="mb-1.5 mt-1"><Progress value={v.cost.paid} max={v.cost.total} /></div>
            pago <b className="tabular-nums text-text">{formatMoney(v.cost.paid)}</b> · falta{" "}
            <b className="tabular-nums text-expense">{formatMoney(v.cost.left)}</b>
          </>
        }
      >
        <div>
          <p className="mb-1 text-xs font-medium">Faturas que vencem em {monthName(v.month)} (compras de {monthName(prev)})</p>
          <ul className="space-y-1">
            {v.cost.invoices.length === 0 && <li className="text-muted">Nenhuma fatura neste mês.</li>}
            {v.cost.invoices.map((x) => (
              <Row key={x.card} label={<>{x.card} · {formatDate(x.dueDate)} {x.left > 0 ? <span className="text-expense">· falta {formatMoney(x.left)}</span> : <span className="text-income">· paga</span>}</>} cents={x.total} />
            ))}
          </ul>
        </div>
        <ul className="space-y-1">
          <Row label="Débitos, Pix e boletos já pagos em conta" cents={v.cost.cashPaid} />
          {v.cost.cashPending > 0 && <Row label="Contas a pagar cadastradas" cents={v.cost.cashPending} />}
          {v.cost.expectedTotal > 0 && <Row label="Fixos previstos que ainda não caíram" cents={v.cost.expectedTotal} />}
          <Row label={`Total de ${monthName(v.month)}`} cents={v.cost.total} strong />
        </ul>
        <p className="text-xs text-muted">
          Compra no cartão entra no mês em que a fatura vence, não no dia da compra. O que você compra agora no cartão
          aparece no custo de {monthName(addMonthsToMonth(v.month, 1))}.
        </p>
        <Link href={`/lancamentos?m=${v.month}&custo=1`} className="text-xs font-medium text-primary">Ver os lançamentos desse custo</Link>
      </Panel>

      <Panel
        title="Custo fixo mensal"
        href={`/contas-do-mes?m=${v.month}`}
        value={<Money cents={v.fixed.total} />}
        note={
          <>
            em conta <b className="tabular-nums text-text">{formatMoney(fixedCash)}</b> · no cartão{" "}
            <b className="tabular-nums text-text">{formatMoney(fixedCard)}</b>
            {v.income.fixedTotal > 0 && (
              <>
                <br />
                renda fixa − custo fixo:{" "}
                <b className={`tabular-nums ${fixedGap < 0 ? "text-expense" : "text-income"}`}>{formatMoney(fixedGap)}</b>
              </>
            )}
          </>
        }
      >
        <ul className="space-y-1">
          {v.fixed.items.map((f, i) => (
            <Row
              key={i}
              label={<>{f.label} <span className="text-xs text-muted">· {f.where} · {TAG[f.source]}</span></>}
              cents={f.amount}
            />
          ))}
          <Row label="Total por mês" cents={v.fixed.total} strong />
        </ul>
        {v.fixed.detected > 0 && (
          <p className="text-xs text-muted">
            Os itens “se repete todo mês” foram achados no extrato (mesmo valor em pelo menos 3 dos últimos 4 meses).
            Para acompanhar o pagamento, cadastre-os como conta fixa: novo lançamento com “Repetir: todo mês”. A lista fica em{" "}
            <Link href="/contas-do-mes" className="font-medium text-primary">Contas do mês</Link>.
          </p>
        )}
      </Panel>

      <Panel
        title={`Parcelas em ${monthName(v.month)}`}
        href="/planejamento"
        value={<Money cents={v.installments.total} />}
        note={
          <>
            empréstimos e financiamentos <b className="tabular-nums text-text">{formatMoney(v.installments.loanTotal)}</b> · cartão{" "}
            <b className="tabular-nums text-text">{formatMoney(v.installments.cardTotal)}</b>
            {v.installments.cardAfter > 0 && (
              <>
                <br />
                ainda faltam <b className="tabular-nums text-text">{formatMoney(v.installments.cardAfter)}</b> de parcelas no cartão
              </>
            )}
          </>
        }
      >
        {v.installments.loans.length > 0 && (
          <div>
            <p className="mb-1 text-xs font-medium">Empréstimos e financiamentos (por mês)</p>
            <ul className="space-y-1">{v.installments.loans.map((l, i) => <Row key={i} label={l.label} cents={l.amount} />)}</ul>
          </div>
        )}
        {v.installments.loanAccounts.length > 0 && (
          <div>
            <p className="mb-1 text-xs font-medium">Saldo devedor</p>
            <ul className="space-y-1">
              {v.installments.loanAccounts.map((l) => (
                <Row
                  key={l.name}
                  label={<>{l.name}{l.installmentsLeft ? <span className="text-xs text-muted"> · {l.installmentsLeft} parcelas restantes</span> : null}</>}
                  cents={Math.max(0, -l.balance)}
                />
              ))}
            </ul>
          </div>
        )}
        <div>
          <p className="mb-1 text-xs font-medium">No cartão, nas faturas de {monthName(v.month)}</p>
          <ul className="space-y-1">
            {v.installments.card.length === 0 && <li className="text-muted">Nenhuma parcela.</li>}
            {v.installments.card.map((c, i) => (
              <Row key={i} label={<>{c.label} <span className="text-xs text-muted">· {c.n}/{c.m} · {c.card}</span></>} cents={c.amount} />
            ))}
          </ul>
        </div>
        <Link href="/planejamento" className="text-xs font-medium text-primary">Quando cada parcela termina</Link>
      </Panel>

      <Panel
        title="Renda"
        href={`/lancamentos?m=${v.month}&tipo=income`}
        value={<>{formatMoney(v.income.fixedTotal)}<span className="text-sm font-normal text-muted"> /mês fixa</span></>}
        note={
          <>
            recebido em {monthName(v.month)} <b className="tabular-nums text-income">{formatMoney(v.income.received)}</b>
            {v.income.toReceive > 0 && <> · a receber <b className="tabular-nums text-text">{formatMoney(v.income.toReceive)}</b></>}
          </>
        }
      >
        <ul className="space-y-1">
          {v.income.fixed.length === 0 && <li className="text-muted">Nenhuma renda fixa cadastrada.</li>}
          {v.income.fixed.map((r, i) => <Row key={i} label={r.label} cents={r.amount} />)}
          {v.income.fixed.length > 0 && <Row label="Renda fixa por mês" cents={v.income.fixedTotal} strong />}
        </ul>
        <p className="text-xs text-muted">
          Renda fixa é o que está cadastrado como receita recorrente. O recebido no mês inclui todas as entradas nas contas
          (inclusive transferências que você mesmo fez de outras contas). Para cadastrar uma renda que se repete, crie a receita
          com “Repetir: todo mês”; ela aparece em <Link href="/contas-do-mes" className="font-medium text-primary">Contas do mês</Link>.
        </p>
      </Panel>
    </div>
  );
}
