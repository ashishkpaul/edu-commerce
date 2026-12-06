import type { CodegenConfig } from '@graphql-codegen/cli';

const config: CodegenConfig = {
    overwrite: true,
    schema: 'src/gql/schema.graphql',
    config: {
        scalars: {
            DateTime: 'string',
            JSON: 'unknown',
            Money: 'number',
            // Vendure server-side Upload maps to StoredMediaUpload-like shape.
            // Using 'any' here avoids coupling generated code to Vendure internals
            // and is more appropriate than the browser `File` type used client-side.
            Upload: 'any',
        },
        namingConvention: {
            enumValues: 'keep',
        },
    },
    generates: {
        'src/gql-generated.ts': {
            plugins: ['typescript', 'typescript-resolvers'],
        },
    },
};

export default config;
