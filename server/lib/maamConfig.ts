export function maamEnabled(): boolean {
  const value = process.env.MAAM_ENABLED
  return value === '1' || value === 'true'
}
