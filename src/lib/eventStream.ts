export async function* readEventStream(
  response: Response,
  { invalidResponse, streamError, readError }: { invalidResponse: string; streamError: string; readError?: string },
) {
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    throw new Error(invalidResponse);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read().catch((error: unknown) => {
        if (readError && error instanceof TypeError) throw new Error(readError);
        throw error;
      });
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let boundary = /\r?\n\r?\n/.exec(buffer);
      while (boundary) {
        const frame = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        const lines = frame.split(/\r?\n/);
        const event = lines.find(line => line.startsWith('event:'))?.slice(6).trim();
        const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        if (event && data) {
          const parsed: unknown = JSON.parse(data);
          if (event === 'error') {
            const message = (parsed as { message?: string } | null)?.message;
            throw new Error(typeof message === 'string' && message ? message : streamError);
          }
          yield { event, data: parsed };
        }
        boundary = /\r?\n\r?\n/.exec(buffer);
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
