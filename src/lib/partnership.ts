export type PartnershipInput = {
  /** Custos pagos pelas contas daqui (despesas e dinheiro posto no bem). */
  paid: number;
  /** Receitas ligadas ao projeto (devoluções, estornos). */
  income: number;
  /** O que voltou do bem para a conta: dinheiro que o sócio mandou. */
  back: number;
  /** O que o sócio pagou direto, sem passar pelas contas daqui. */
  partnerPaid: number;
  /** Parte do sócio, em centésimos de % (5000 = metade). */
  shareBps: number;
};

/**
 * Lucro da revenda (negativo é prejuízo). Com sócio, `toPartner` é o que cabe a ele do dinheiro da
 * venda, supondo que você receba tudo: o que ele colocou mais a parte dele no lucro.
 */
export function saleResult(i: { sale: number; total: number; shareBps: number; theirPaid: number }) {
  const profit = i.sale - i.total;
  const theirs = Math.round((profit * i.shareBps) / 10000);
  return { profit, theirs, mine: profit - theirs, toPartner: i.theirPaid + theirs };
}

/**
 * Projeto em sociedade: custo total (o que saiu daqui + o que o sócio pagou direto), a parte de
 * cada um e o acerto. `owed` positivo: o sócio ainda deve; negativo: ele pagou além da parte dele.
 */
export function partnership(i: PartnershipInput) {
  const total = i.paid - i.income + i.partnerPaid;
  const theirs = Math.round((total * i.shareBps) / 10000);
  const theirPaid = i.back + i.partnerPaid;
  return { total, theirs, mine: total - theirs, theirPaid, owed: theirs - theirPaid };
}
