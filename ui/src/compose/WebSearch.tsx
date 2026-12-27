import { ArrowRight, ArrowUpRight, LockKeyhole, Search, ShieldCheck, X } from 'lucide-react';
import React from 'react';
import { ConsoleButton } from '../nfc/components/ui/ConsoleButton';
import { t } from '../text';

/** 像网址就直接打开，否则搜索。 */
const target = (text: string) => /^https?:\/\//.test(text) ? text
  : /^[\w-]+(\.[\w-]+)+/.test(text) ? 'https://' + text : 'https://www.google.com/search?q=' + encodeURIComponent(text);

interface Props {
  value: string;
  inherited: boolean;
  onChange: (value: string) => void;
  onReturn: () => void;
}

export function WebSearch({ value, inherited, onChange, onReturn }: Props) {
  const [confirm, setConfirm] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);
  const composing = React.useRef(false);
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!value.trim() || composing.current) return;
    if (inherited) setConfirm(true);
    else location.href = target(value.trim());
  };
  const edit = (next: string) => { setConfirm(false); onChange(next); };
  const returnDraft = t('回到 Claude');
  return <form className="islet-ask" onSubmit={submit} onKeyDown={event => {
    if (event.key === 'Escape' && confirm && !event.nativeEvent.isComposing) { setConfirm(false); input.current?.focus(); }
  }}>
    <div className="islet-web-row">
      <Search size={21} strokeWidth={1.8} />
      <input ref={input} autoFocus aria-label={t('搜索或输入网址')} placeholder={t('搜索或输入网址')} autoComplete="off" spellCheck={false}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        value={value} onChange={event => edit(event.target.value)} />
      {value && <button className="islet-clear" type="button" aria-label={t('清空搜索')} onClick={() => { edit(''); input.current?.focus(); }}><X size={15} /></button>}
      <ConsoleButton type="submit" variant="primary" aria-label={t('前往')} title={t('前往')} leadingIcon={<ArrowRight size={23} />} />
    </div>
    {inherited && (confirm ? <section className="islet-receipt" role="alert">
      <ShieldCheck size={20} /><span><strong>{t('要用这段 Claude 草稿搜索吗？')}</strong><small>{t('搜索引擎将收到上面的文字，不含附件。')}</small></span>
      <button type="button" onClick={() => { location.href = 'https://www.google.com/search?q=' + encodeURIComponent(value.trim()); }}>{t('仍要搜索')}</button>
      <button type="button" className="islet-action" autoFocus onClick={onReturn}>{returnDraft}</button>
    </section> : <aside className="islet-origin"><LockKeyhole size={14} />{t('文字来自 Claude 草稿')}
      <button type="button" onClick={onReturn}>{returnDraft}<ArrowUpRight size={14} /></button></aside>)}
  </form>;
}
