/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

// Tombol salin ke clipboard — dipakai ARKX Animasi dan Drama Cina.
export const CopyButton = ({ text, title, label, className }: { text: string, title?: string, label?: string, className?: string }) => {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    try {
      const textArea = document.createElement("textarea");
      textArea.value = text;
      textArea.style.position = "fixed";
      textArea.style.left = "-999999px";
      textArea.style.top = "-999999px";
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();

      try {
        document.execCommand('copy');
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } catch {} finally {
        document.body.removeChild(textArea);
      }
    } catch {}
  };

  if (label) {
    return (
      <button
        onClick={handleCopy}
        className={className || "flex items-center justify-center gap-2 px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-xl text-xs font-bold transition-colors shadow-sm"}
        title={title || "Salin ke clipboard"}
      >
        {copied ? <Check className="w-4 h-4 text-green-600" /> : <Copy className="w-4 h-4" />}
        {copied ? "Berhasil Disalin!" : label}
      </button>
    );
  }

  return (
    <button
      onClick={handleCopy}
      className={className || "p-2 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors"}
      title={title || "Salin ke clipboard"}
    >
      {copied ? <Check className="w-4 h-4 text-green-600" /> : <Copy className="w-4 h-4" />}
    </button>
  );
};
