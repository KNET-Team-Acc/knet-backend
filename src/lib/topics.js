/**
 * Temas de las charlas (knet-backend#27). Cada charla admite hasta 6, elegidos del catálogo o propios del
 * organizador. GET /api/topics sugiere el catálogo base + los temas de los eventos y charlas publicados.
 */

export const TOPIC_MAX = 6;
export const TOPIC_LEN = 60;

/** Catálogo base de temas sugeridos (se amplía con lo que usan los eventos publicados) */
export const BASE_TOPICS = [
  "Agentes de IA", "IA generativa", "MCP", "RAG", "Evaluación de modelos", "IA explicable", "IA responsable", "Observabilidad",
  "Datos", "Analítica", "Gobierno de datos", "Ciberseguridad", "Nube", "Plataformas internas", "DevOps", "Arquitectura",
  "Gemelos digitales", "IoT", "Mantenimiento predictivo", "Transición energética", "Smart cities", "Movilidad",
  "Open Finance", "Pagos", "Riesgo crediticio", "Fintech", "Regulación",
  "Educación", "EdTech", "Talento", "Gestión del cambio", "Liderazgo", "Producto", "Diseño", "Experiencia de cliente",
  "Escalar IA", "Métricas de valor", "Innovación", "Startups", "Emprendimiento", "Sostenibilidad", "Salud digital",
];

/** Limpia un tema escrito a mano: sin < > ni comillas dobles, espacios normalizados, hasta 60 caracteres */
export const cleanTopic = (t) => String(t ?? "").replace(/[<>"]/g, "").replace(/\s+/g, " ").trim().slice(0, TOPIC_LEN);

/** Lista de temas sin vacíos ni repetidos (sin distinguir mayúsculas), como mucho TOPIC_MAX */
export function cleanTopics(list) {
  const seen = new Set(), out = [];
  for (const t of list || []) {
    const c = cleanTopic(t), k = c.toLocaleLowerCase("es");
    if (!c || seen.has(k)) continue;
    seen.add(k); out.push(c);
  }
  return out.slice(0, TOPIC_MAX);
}
