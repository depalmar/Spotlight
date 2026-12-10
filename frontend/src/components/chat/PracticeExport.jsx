import MarkdownExportActions from '../MarkdownExportActions';
import { markdownFileName, practiceMarkdown } from '../../markdownExport';

// Copy / Download .md for a finished mock interview's closing summary.
// Renders nothing until the conversation has a summary to export.
export default function PracticeExport({ conversation }) {
  if (!conversation?.ended) return null;
  return (
    <MarkdownExportActions
      what="interview summary"
      size="md"
      markdown={practiceMarkdown(conversation)}
      fileName={markdownFileName('interview-practice', conversation.job)}
    />
  );
}
