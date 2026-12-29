/**
 * A SITUAÇÃO DO REGISTRO de cada ramal no PABX.
 *
 * A ARI cria o registro mas não diz se ele deu certo; quem diz é a interface de gerência do
 * Asterisk, servida pelo mesmo HTTP interno da ARI (`/rawman`, asterisk/manager.conf).
 * A credencial vai no corpo, nunca na URL.
 */
import { ramalDoEndpoint } from "./objetos";

export type SituacaoDoRegistro = "conectado" | "recusado" | "sem_resposta";

/**
 * O Asterisk escreve "Rejected" tanto para a senha recusada quanto para o PABX que não
 * respondeu. O que separa é `NextReg`: recusa definitiva não tem próxima tentativa.
 */
export function lerRegistros(texto: string): Map<string, SituacaoDoRegistro> {
  const saida = new Map<string, SituacaoDoRegistro>();
  for (const bloco of texto.split(/\r?\n\r?\n/)) {
    const campos = new Map(
      bloco.split(/\r?\n/).flatMap((linha) => {
        const i = linha.indexOf(":");
        return i > 0 ? [[linha.slice(0, i).trim(), linha.slice(i + 1).trim()] as const] : [];
      }),
    );
    if (campos.get("Event") !== "OutboundRegistrationDetail") continue;
    const id = ramalDoEndpoint(campos.get("ObjectName") ?? "");
    if (!id) continue;
    const status = campos.get("Status");
    const proxima = Number(campos.get("NextReg") ?? "0");
    saida.set(
      id,
      status === "Registered" ? "conectado" : status === "Rejected" && !(proxima > 0) ? "recusado" : "sem_resposta",
    );
  }
  return saida;
}

export async function situacaoDosRegistros(): Promise<Map<string, SituacaoDoRegistro>> {
  const url = `${process.env.ARI_URL}/rawman`;
  const enviar = (corpo: Record<string, string>, cookie?: string) =>
    fetch(url, {
      method: "POST",
      body: new URLSearchParams(corpo),
      headers: cookie ? { cookie } : {},
      signal: AbortSignal.timeout(5_000),
    });
  const entrada = await enviar({
    action: "Login",
    username: process.env.ARI_USERNAME ?? "",
    secret: process.env.ARI_PASSWORD ?? "",
  });
  const cookie = entrada.headers.get("set-cookie")?.split(";")[0];
  if (!cookie || !(await entrada.text()).includes("Response: Success")) {
    throw new Error("a gerência do Asterisk recusou a entrada (asterisk/manager.conf)");
  }
  try {
    return lerRegistros(await (await enviar({ action: "PJSIPShowRegistrationsOutbound" }, cookie)).text());
  } finally {
    await enviar({ action: "Logoff" }, cookie).catch(() => undefined);
  }
}
