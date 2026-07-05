/**
 * remark-callouts — GitHub alert syntax without the dependency.
 *
 *   > [!NOTE]
 *   > Body text…
 *
 * becomes a blockquote carrying `data-callout="note"` + a class, with the
 * marker line stripped. markdown-config's blockquote component reads the
 * data attribute to pick an icon; globals.css does the visual work. Five
 * GitHub types supported; anything else stays a plain blockquote.
 */

interface MdText { type: 'text'; value: string }
interface MdParent { type: string; children?: MdNode[]; data?: { hProperties?: Record<string, string> } }
type MdNode = (MdText | MdParent) & { data?: { hProperties?: Record<string, string> } };

const CALLOUT_RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/;

function visit(node: MdNode, fn: (n: MdParent) => void): void {
  if ('children' in node && Array.isArray(node.children)) {
    if (node.type === 'blockquote') fn(node as MdParent);
    for (const child of node.children) visit(child, fn);
  }
}

export function remarkCallouts() {
  return (tree: MdNode): void => {
    visit(tree, (bq) => {
      const firstPara = bq.children?.[0] as MdParent | undefined;
      if (!firstPara || firstPara.type !== 'paragraph') return;
      const firstText = firstPara.children?.[0] as MdText | undefined;
      if (!firstText || firstText.type !== 'text') return;
      const m = CALLOUT_RE.exec(firstText.value);
      if (!m) return;

      const kind = m[1]!.toLowerCase();
      firstText.value = firstText.value.slice(m[0].length);
      // Marker was the whole line: drop the now-empty text node (and a
      // leading break) so the body doesn't start with a blank line.
      if (firstText.value === '') {
        firstPara.children!.shift();
        if ((firstPara.children![0] as MdParent | undefined)?.type === 'break') {
          firstPara.children!.shift();
        }
        if (firstPara.children!.length === 0) bq.children!.shift();
      }
      bq.data = bq.data ?? {};
      bq.data.hProperties = { ...bq.data.hProperties, 'data-callout': kind };
    });
  };
}
