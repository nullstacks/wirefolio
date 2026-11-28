import { memo, type ReactNode } from 'react';
import Prism from 'prismjs';

export type ResponseLanguage = 'markup' | 'css' | 'javascript';

// React owns the source view. Tokenize captured text without letting Prism scan or rewrite the DOM.
Prism.manual = true;

function renderToken(token: Prism.TokenStream, key: number): ReactNode {
  if (typeof token === 'string') return token;
  if (Array.isArray(token)) return token.map(renderToken);
  return <span key={key} className={`syntax-${token.type}`}>{renderToken(token.content, 0)}</span>;
}

export default memo(function ResponseSyntax({ text, language }: { text: string; language: ResponseLanguage }) {
  return Prism.tokenize(text, Prism.languages[language]).map(renderToken);
});
