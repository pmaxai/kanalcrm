import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { parse } from 'yaml';

const require = createRequire(import.meta.url);
const contractPath = require.resolve('@kanalcrm/contracts/openapi.yaml');

interface MediaType {
  schema?: { $ref?: string };
}
interface Response {
  $ref?: string;
  content?: Record<string, MediaType>;
}
interface Operation {
  responses: Record<string, Response>;
}
export interface OpenApiDocument {
  paths: Record<string, Record<string, Operation>>;
  components: { responses?: Record<string, Response> };
}

export const contract = parse(readFileSync(contractPath, 'utf8')) as OpenApiDocument;

// ajv-formats is published as CommonJS; its default export sits one level deeper under ESM.
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ??
  addFormatsModule) as (ajv: Ajv2020) => Ajv2020;

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(contract, 'openapi', undefined, false);

function resolveResponse(response: Response): Response {
  if (!response.$ref) return response;
  const name = response.$ref.replace('#/components/responses/', '');
  const resolved = contract.components.responses?.[name];
  if (!resolved) throw new Error(`Antwort ${response.$ref} fehlt im Vertrag`);
  return resolved;
}

export const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch'] as const;

/**
 * Fails if a response does not match the contract: status, media type and body schema.
 * Path is the contract path without the /api prefix, e.g. "/me".
 */
export function expectMatchesContract(
  path: string,
  method: (typeof HTTP_METHODS)[number],
  response: { statusCode: number; headers: Record<string, unknown>; body: string },
): void {
  const operation = contract.paths[path]?.[method];
  if (!operation) throw new Error(`${method.toUpperCase()} ${path} fehlt im Vertrag`);

  const declared = operation.responses[String(response.statusCode)];
  if (!declared) {
    throw new Error(
      `Status ${response.statusCode} ist für ${method.toUpperCase()} ${path} nicht im Vertrag`,
    );
  }

  const mediaType =
    String(response.headers['content-type'] ?? '')
      .split(';')[0]
      ?.trim() ?? '';
  const content = resolveResponse(declared).content ?? {};
  const schemaRef = content[mediaType]?.schema?.$ref;
  if (!schemaRef) {
    throw new Error(`Medientyp "${mediaType}" ist für ${response.statusCode} nicht im Vertrag`);
  }

  const validate = ajv.getSchema(`openapi${schemaRef}`);
  if (!validate) throw new Error(`Schema ${schemaRef} fehlt im Vertrag`);
  const body: unknown = JSON.parse(response.body);
  if (!validate(body)) {
    throw new Error(`Antwort passt nicht zum Vertrag: ${ajv.errorsText(validate.errors)}`);
  }
}
