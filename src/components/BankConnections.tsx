"use client";

import dynamic from "next/dynamic";
import { useState, useTransition } from "react";
import { disconnectBank, finishBankConnection, startBankConnection, syncBankConnection, type BankSyncResult } from "@/actions/bank";

// O widget do Pluggy só existe no navegador.
const PluggyConnect = dynamic(() => import("react-pluggy-connect").then((m) => m.PluggyConnect), { ssr: false });

export type BankConnectionView = {
  id: string;
  name: string;
  needsReconnect: boolean;
  lastSync: string | null;
  lastError: string | null;
  accounts: string[];
};

function summary(r: BankSyncResult): string {
  if ("error" in r) return r.error;
  const parts = [];
  if (r.newAccounts) parts.push(`${r.newAccounts} ${r.newAccounts === 1 ? "conta nova" : "contas novas"}`);
  parts.push(r.imported ? `${r.imported} ${r.imported === 1 ? "lançamento novo" : "lançamentos novos"}` : "nenhum lançamento novo");
  return `Sincronizado: ${parts.join(" e ")}.`;
}

export function BankConnections({ connections, configured }: { connections: BankConnectionView[]; configured: boolean }) {
  const [widget, setWidget] = useState<{ token: string; itemId?: string } | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, start] = useTransition();

  function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setMessage(null);
    start(async () => {
      try {
        await fn();
      } catch {
        setMessage({ text: "Algo deu errado. Tente de novo.", error: true });
      } finally {
        setBusy(null);
      }
    });
  }

  const open = (connectionId?: string) =>
    run(connectionId ?? "new", async () => {
      const r = await startBankConnection(connectionId);
      if ("error" in r) setMessage({ text: r.error, error: true });
      else setWidget(r);
    });

  const report = (r: BankSyncResult) => setMessage({ text: summary(r), error: "error" in r });

  if (!configured) {
    return (
      <div className="card text-sm text-muted">
        Para conectar seus bancos pelo Open Finance, o administrador precisa cadastrar as credenciais do Pluggy
        (<code>PLUGGY_CLIENT_ID</code> e <code>PLUGGY_CLIENT_SECRET</code>) nas variáveis de ambiente do servidor.
      </div>
    );
  }

  return (
    <div>
      {connections.length === 0 ? (
        <div className="card text-sm text-muted">
          Conecte um banco para trazer contas, cartões e lançamentos automaticamente. Você autoriza no próprio banco,
          só para leitura, e pode desconectar quando quiser.
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {connections.map((c) => (
            <li key={c.id} className="card">
              <p className="truncate font-medium">{c.name}</p>
              <p className="text-xs text-muted">
                {c.accounts.length ? c.accounts.join(", ") : "Nenhuma conta importada ainda"}
              </p>
              <p className="mt-2 text-xs text-muted">
                {c.lastSync ? `Última sincronização: ${c.lastSync}` : "Ainda não sincronizado"}
              </p>
              {c.lastError && <p role="alert" className="mt-1 text-sm text-expense">{c.lastError}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {c.needsReconnect ? (
                  <button type="button" className="btn btn-sm btn-primary" disabled={busy !== null} onClick={() => open(c.id)}>
                    Reconectar
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy !== null}
                    onClick={() => run(c.id, async () => report(await syncBankConnection(c.id)))}
                  >
                    {busy === c.id ? "Sincronizando…" : "Sincronizar agora"}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy !== null}
                  onClick={() => {
                    if (!confirm(`Desconectar ${c.name}? As contas e os lançamentos já importados continuam no app.`)) return;
                    run(c.id, async () => {
                      const r = await disconnectBank(c.id);
                      if (r.error) setMessage({ text: r.error, error: true });
                    });
                  }}
                >
                  Desconectar
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => open()}>
          {busy === "new" ? "Abrindo…" : "+ Conectar banco"}
        </button>
        {busy === "finish" && <p className="text-sm text-muted">Buscando contas e lançamentos… pode levar até um minuto.</p>}
        {message && (
          <p role={message.error ? "alert" : "status"} className={`text-sm ${message.error ? "text-expense" : "text-muted"}`}>
            {message.text}
          </p>
        )}
      </div>

      {widget && (
        <PluggyConnect
          connectToken={widget.token}
          updateItem={widget.itemId}
          language="pt"
          onSuccess={({ item }) => {
            setWidget(null);
            run("finish", async () => report(await finishBankConnection(item.id)));
          }}
          onError={(e) => {
            // Banco já conectado antes (por exemplo, numa tentativa que não terminou): aproveita a conexão existente.
            const existing = e.data?.item?.id;
            if (existing) {
              setWidget(null);
              run("finish", async () => report(await finishBankConnection(existing)));
            } else if (`${e.code ?? ""} ${e.message ?? ""}`.includes("ITEM_USER_ALREADY_EXISTS")) {
              setWidget(null);
              setMessage({
                text: connections.length
                  ? "Essa conexão já existe. Se ela já aparece acima, toque em Sincronizar agora: uma conexão traz todas as contas daquele login."
                  : "Essa conexão já existe no Pluggy, feita fora do app. Apague-a no painel do Pluggy e conecte de novo por aqui.",
                error: true,
              });
            } else {
              setMessage({ text: e.message || "A conexão com o banco não foi concluída.", error: true });
            }
          }}
          onClose={() => setWidget(null)}
          onLoadError={() => {
            setWidget(null);
            setMessage({ text: "Não consegui abrir a tela de conexão do Pluggy.", error: true });
          }}
        />
      )}
    </div>
  );
}
