/**
 * Comunicados que vencen (migración 095). Un comunicado que anuncia una
 * actividad declara su fecha en `activity_date`; desde el día siguiente
 * —día civil de Montevideo— sale de la lista del creyente y del Inicio.
 * Sin fecha no vence. Puro: lo usan las pantallas y la capa de datos.
 */

/** El día civil de Montevideo, "yyyy-mm-dd". */
export function todayMontevideo(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Montevideo" }).format(
    new Date()
  );
}

/** ¿La actividad que anuncia ya pasó? El mismo día todavía se muestra. */
export function isPastActivity(
  m: { activity_date?: string | null },
  today: string = todayMontevideo()
): boolean {
  return !!m.activity_date && m.activity_date < today;
}
