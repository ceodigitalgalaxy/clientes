/* CRM: etapas do funil, serviços e campos do cliente (o banco confere tudo de novo). */

export const STAGES = Object.freeze([
  { key: "lead", label: "Lead" },
  { key: "proposta", label: "Proposta enviada" },
  { key: "negociacao", label: "Negociação" },
  { key: "ativo", label: "Cliente ativo" },
  { key: "pausado", label: "Pausado" },
  { key: "encerrado", label: "Encerrado" }
]);
export const STAGE_LABEL = Object.freeze(Object.fromEntries(STAGES.map((s) => [s.key, s.label])));
export const isStage = (k) => Object.hasOwn(STAGE_LABEL, k);

/** Serviços que a agência oferece (os mesmos do briefing de início) */
export const SERVICES = Object.freeze([
  "Gestão de redes sociais", "Planejamento de conteúdo", "Criação de artes", "Tráfego pago",
  "Identidade visual", "Sites e landing pages", "Fotos e vídeos", "Consultoria de marketing"
]);

export const NOTE_KINDS = Object.freeze({ anotacao: "Anotação", reuniao: "Reunião", ligacao: "Ligação", whatsapp: "WhatsApp", email: "E-mail" });
export const FILE_KINDS = Object.freeze({ contrato: "Contrato", proposta: "Proposta", outro: "Outro" });

const clean = (v) => { const s = String(v ?? "").trim(); return s || null; };
const list = (v) => [...new Set((Array.isArray(v) ? v : String(v ?? "").split(/[,;\n]/)).map((x) => String(x).trim()).filter(Boolean))];

/** WhatsApp: só dígitos (10 a 13, com DDD e DDI opcional) */
export function phoneDigits(v) { return String(v ?? "").replace(/\D/g, ""); }
export function formatPhone(digits) {
  const d = String(digits || "");
  const local = d.length > 11 && d.startsWith("55") ? d.slice(2) : d;
  if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  return d;
}
/** Instagram: aceita @perfil ou o link do perfil; guarda só o nome */
export function instagramHandle(v) {
  const t = String(v ?? "").trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").split(/[/?#]/)[0];
  return t || null;
}
/** CPF/CNPJ: só dígitos */
export function documentDigits(v) { return String(v ?? "").replace(/\D/g, ""); }
export function formatDocument(d) {
  const s = String(d || "");
  if (s.length === 11) return `${s.slice(0, 3)}.${s.slice(3, 6)}.${s.slice(6, 9)}-${s.slice(9)}`;
  if (s.length === 14) return `${s.slice(0, 2)}.${s.slice(2, 5)}.${s.slice(5, 8)}/${s.slice(8, 12)}-${s.slice(12)}`;
  return s;
}

/** Campos do CRM (somados aos do cadastro em rules.validateClient) */
export function validateCrm(input = {}) {
  const errors = {};
  const value = {
    stage: isStage(input.stage) ? input.stage : "ativo",
    whatsapp: phoneDigits(input.whatsapp) || null,
    instagram: instagramHandle(input.instagram),
    document: documentDigits(input.document) || null,
    city: clean(input.city),
    services: list(input.services),
    start_date: clean(input.start_date),
    tags: list(input.tags).map((t) => t.slice(0, 30))
  };
  if (value.whatsapp && !/^[0-9]{10,13}$/.test(value.whatsapp)) errors.whatsapp = "Informe o WhatsApp com DDD (ex.: (19) 98765-4321).";
  if (value.instagram && !/^[A-Za-z0-9._]{1,30}$/.test(value.instagram)) errors.instagram = "Use o @ do perfil (ex.: @padariacentral).";
  if (value.document && !/^([0-9]{11}|[0-9]{14})$/.test(value.document)) errors.document = "CPF (11 dígitos) ou CNPJ (14 dígitos).";
  if (value.city && value.city.length > 80) errors.city = "Use até 80 caracteres.";
  if (value.services.length > 20) errors.services = "No máximo 20 serviços.";
  if (value.tags.length > 20) errors.tags = "No máximo 20 etiquetas.";
  if (value.start_date && !/^\d{4}-\d{2}-\d{2}$/.test(value.start_date)) errors.start_date = "Data inválida.";
  return { value, errors };
}
