/** 划词工具栏的禁用网站列表：保存主机名，匹配时包含子域名 */

/** 把用户输入（网址或主机名）整理成主机名；无效时返回 null。去掉开头的 www. */
export function normalizeSite(input: string): string | null {
  const raw = input.trim().toLowerCase();
  if (!raw) return null;
  try {
    const host = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(raw) ? raw : `http://${raw}`).hostname;
    if (!host || !/^[a-z0-9.-]+$/.test(host) || (!host.includes('.') && host !== 'localhost')) return null;
    return host.replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** example.com 同时匹配 example.com、www.example.com、docs.example.com */
export function isSiteDisabled(hostname: string, sites: readonly string[] | undefined): boolean {
  const host = hostname.toLowerCase().replace(/^www\./, '');
  return !!sites?.some((s) => host === s || host.endsWith(`.${s}`));
}
