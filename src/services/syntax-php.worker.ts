import './syntax-php-environment';
import { Engine } from 'php-parser';
import { startSyntaxWorker } from './syntax-worker';

interface PhpSyntaxError extends SyntaxError {
  lineNumber?: number;
  columnNumber?: number;
}

void startSyntaxWorker(() => {
  const parser = new Engine({ parser: { version: 805 } });
  return (source) => {
    try {
      parser.parseCode(source, 'editor.php');
      return [];
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      const { lineNumber = 1, columnNumber = 0, message } = error as PhpSyntaxError;
      return [{
        line: lineNumber,
        column: columnNumber + 1,
        message,
        source: 'PHP parser',
        documentationUrl: 'https://www.php.net/manual/en/langref.php',
      }];
    }
  };
});
