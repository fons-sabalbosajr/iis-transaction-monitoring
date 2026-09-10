// Render VERA's answer.
//
// The model is asked for light Markdown — bold, numbered steps, bullets, and the
// occasional table — so a plain <pre> throws away structure the answer relies on
// and dangerouslySetInnerHTML is not worth the risk on model output. This walks
// the text and returns React elements, so nothing is ever parsed as HTML.

import { Fragment } from 'react';

// **bold**, *italic* and `code` inside a single line.
const inline = (line, keyPrefix) => {
  const parts = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match = pattern.exec(line);
  let index = 0;

  while (match) {
    if (match.index > lastIndex) parts.push(line.slice(lastIndex, match.index));
    const token = match[0];
    const key = `${keyPrefix}-i${index}`;
    index += 1;
    if (token.startsWith('**')) parts.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith('`')) parts.push(<code key={key}>{token.slice(1, -1)}</code>);
    else parts.push(<em key={key}>{token.slice(1, -1)}</em>);
    lastIndex = match.index + token.length;
    match = pattern.exec(line);
  }
  if (lastIndex < line.length) parts.push(line.slice(lastIndex));
  return parts.length ? parts : [line];
};

const isTableRow = (line) => /^\s*\|.*\|\s*$/.test(line);
const isDivider = (line) => /^\s*\|[\s:|-]+\|\s*$/.test(line);
const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());

export const renderAnswer = (answer) => {
  const lines = String(answer || '').replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    if (!line.trim()) {
      index += 1;
      continue;
    }

    // Markdown table.
    if (isTableRow(line)) {
      const rows = [];
      while (index < lines.length && isTableRow(lines[index])) {
        if (!isDivider(lines[index])) rows.push(cells(lines[index]));
        index += 1;
      }
      if (rows.length) {
        const [head, ...body] = rows;
        blocks.push(
          <div className="vera-table-scroll" key={`t${index}`}>
            <table className="vera-table">
              <thead>
                <tr>{head.map((cell, i) => <th key={i}>{inline(cell, `th${index}-${i}`)}</th>)}</tr>
              </thead>
              <tbody>
                {body.map((row, r) => (
                  <tr key={r}>{row.map((cell, c) => <td key={c}>{inline(cell, `td${index}-${r}-${c}`)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
      }
      continue;
    }

    // Ordered list.
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items = [];
      while (index < lines.length && /^\s*\d+[.)]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*\d+[.)]\s+/, ''));
        index += 1;
      }
      blocks.push(
        <ol className="vera-list" key={`o${index}`}>
          {items.map((item, i) => <li key={i}>{inline(item, `oi${index}-${i}`)}</li>)}
        </ol>,
      );
      continue;
    }

    // Unordered list.
    if (/^\s*[-*•]\s+/.test(line)) {
      const items = [];
      while (index < lines.length && /^\s*[-*•]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*[-*•]\s+/, ''));
        index += 1;
      }
      blocks.push(
        <ul className="vera-list" key={`u${index}`}>
          {items.map((item, i) => <li key={i}>{inline(item, `ui${index}-${i}`)}</li>)}
        </ul>,
      );
      continue;
    }

    // Heading.
    if (/^#{1,4}\s+/.test(line)) {
      blocks.push(<p className="vera-heading" key={`h${index}`}>{inline(line.replace(/^#{1,4}\s+/, ''), `hh${index}`)}</p>);
      index += 1;
      continue;
    }

    // Paragraph: absorb consecutive plain lines so a wrapped sentence stays one block.
    const paragraph = [];
    while (
      index < lines.length
      && lines[index].trim()
      && !isTableRow(lines[index])
      && !/^\s*\d+[.)]\s+/.test(lines[index])
      && !/^\s*[-*•]\s+/.test(lines[index])
      && !/^#{1,4}\s+/.test(lines[index])
    ) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    blocks.push(
      <p key={`p${index}`}>
        {paragraph.map((part, i) => (
          <Fragment key={i}>
            {i > 0 && ' '}
            {inline(part, `pp${index}-${i}`)}
          </Fragment>
        ))}
      </p>,
    );
  }

  return blocks;
};
