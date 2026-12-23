/**
 * True for a name that is only a web address ("thepartysource.com"): what a lead is called when nothing better was
 * found. Names a shop really trades under, like "InternetWines.com", have capitals or spaces and are fine.
 */
export function isWebAddressName(name: string): boolean {
  return /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(name.trim());
}
