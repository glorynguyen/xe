// bundle-context-with-tokens.js
// A Node.js script to trace local imports, combine source code,
// and calculate the estimated token count for AI context.

import fs from 'fs';
import path from 'path';

// --- CONFIGURATION ---

// The name of the output file that will be created.
const OUTPUT_FILE = 'context-bundle.txt';

// File extensions to check for when an import path doesn't have one.
// Order matters: .ts and .tsx are checked before .js and .jsx.
const RESOLVE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.css', '.json'];

// Regex to find import statements for local files (starting with ./ or ../).
// It captures the path from statements like:
// import ... from './path';
// import './path';
// import('./path'); (basic dynamic import)
const IMPORT_REGEX = /from\s*['"](\.\.?\/[^'"]+)['"]|import\s*['"](\.\.?\/[^'"]+)['"]|import\s*\(['"](\.\.?\/[^'"]+)['"]\)/g;

// --- SCRIPT LOGIC ---

/**
 * Estimates the number of tokens in a given text based on character count.
 * This uses the common heuristic that 1 token is approximately 4 characters.
 * @param {string} text - The text to analyze.
 * @returns {number} The estimated token count, rounded up.
 */
function estimateTokens(text) {
    if (!text) return 0;
    // A simple and widely used heuristic for token estimation.
    // It's a good approximation for models like GPT.
    return Math.ceil(text.length / 4);
}

/**
 * Resolves an import path to an actual file path on disk.
 * It handles extensionless imports (e.g., './App') and directory imports (e.g., './components' -> './components/index.ts').
 * @param {string} importPath - The relative path from the import statement.
 * @param {string} basePath - The directory of the file containing the import.
 * @returns {string|null} The resolved absolute file path, or null if not found.
 */
function resolveFilePath(importPath, basePath) {
    const resolvedPath = path.resolve(basePath, importPath);

    // 1. Check if the path as-is points to a file.
    if (fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isFile()) {
        return resolvedPath;
    }

    // 2. Check for the path with supported extensions.
    for (const ext of RESOLVE_EXTENSIONS) {
        const pathWithExt = `${resolvedPath}${ext}`;
        if (fs.existsSync(pathWithExt) && fs.statSync(pathWithExt).isFile()) {
            return pathWithExt;
        }
    }

    // 3. Check if it's a directory with an index file.
    for (const ext of RESOLVE_EXTENSIONS) {
        const indexPath = path.join(resolvedPath, `index${ext}`);
        if (fs.existsSync(indexPath) && fs.statSync(indexPath).isFile()) {
            return indexPath;
        }
    }

    return null; // Could not resolve the path.
}

/**
 * Finds all unique, resolved local import paths within a file's content.
 * @param {string} content - The source code of the file.
 * @param {string} basePath - The directory of the file.
 * @returns {string[]} An array of absolute paths to imported files.
 */
function findImports(content, basePath) {
    const imports = new Set();
    let match;

    while ((match = IMPORT_REGEX.exec(content)) !== null) {
        // The path is in capture group 1, 2, or 3.
        const importPath = match[1] || match[2] || match[3];
        if (importPath) {
            const resolvedPath = resolveFilePath(importPath, basePath);
            if (resolvedPath) {
                imports.add(resolvedPath);
            } else {
                console.warn(`[Warning] Could not resolve import '${importPath}' in '${basePath}'`);
            }
        }
    }

    return Array.from(imports);
}

/**
 * Recursively traverses the dependency graph and collects file contents.
 * @param {string} filePath - The absolute path of the file to process.
 * @param {Map<string, string>} collectedFiles - A map to store file paths and their content.
 * @param {Set<string>} processedPaths - A set to prevent infinite loops from circular dependencies.
 */
async function traverseAndCollect(filePath, collectedFiles, processedPaths) {
    if (processedPaths.has(filePath)) {
        return; // Already processed, stop recursion.
    }
    processedPaths.add(filePath);

    try {
        const content = await fs.promises.readFile(filePath, 'utf-8');
        const relativePath = path.relative(process.cwd(), filePath);

        // Store the file content, keyed by its relative path for consistent output.
        collectedFiles.set(relativePath, content);

        console.log(`[+] Processed: ${relativePath}`);

        const basePath = path.dirname(filePath);
        const imports = findImports(content, basePath);

        // Recursively process all found imports.
        for (const importPath of imports) {
            await traverseAndCollect(importPath, collectedFiles, processedPaths);
        }
    } catch (error) {
        console.error(`[Error] Failed to read or process file '${filePath}': ${error.message}`);
    }
}

/**
 * The main function to execute the script.
 */
async function main() {
    const entryFile = process.argv[2];

    if (!entryFile) {
        console.error('Error: Please provide an entry file path.');
        console.log('Usage: node bundle-context-with-tokens.js <path/to/your/entry/file.tsx>');
        process.exit(1);
    }

    const absoluteEntryPath = path.resolve(entryFile);

    if (!fs.existsSync(absoluteEntryPath)) {
        console.error(`Error: Entry file not found at '${absoluteEntryPath}'`);
        process.exit(1);
    }

    console.log(`Starting analysis from entry file: ${absoluteEntryPath}`);

    const collectedFiles = new Map();
    const processedPaths = new Set();

    await traverseAndCollect(absoluteEntryPath, collectedFiles, processedPaths);
    
    // Sort files alphabetically by path for a predictable output.
    const sortedFiles = new Map([...collectedFiles.entries()].sort());

    // First, build the body of the file by concatenating all collected file contents.
    let fileBodyContent = '';
    for (const [relativePath, content] of sortedFiles) {
        const header = `// FILE: ${relativePath.replace(/\\/g, '/')}\n// ===================================\n\n`;
        const footer = `\n// END FILE: ${relativePath.replace(/\\/g, '/')}\n// ===================================\n\n`;
        fileBodyContent += header + content + footer;
    }

    // Now, calculate tokens from the complete content.
    const totalChars = fileBodyContent.length;
    const estimatedTokens = estimateTokens(fileBodyContent);
    const formattedTokens = new Intl.NumberFormat().format(estimatedTokens);
    const formattedChars = new Intl.NumberFormat().format(totalChars);

    // Then, create the file header with all the final metadata.
    let headerContent = `/* This file was generated by bundle-context-with-tokens.js */\n`;
    headerContent += `/* Entry file: ${entryFile} */\n`;
    headerContent += `/* Total files bundled: ${sortedFiles.size} */\n`;
    headerContent += `/* Total characters: ${formattedChars} */\n`;
    headerContent += `/* Estimated Tokens: ~${formattedTokens} (based on 1 token ~= 4 chars) */\n`;
    headerContent += `/* Generated on: ${new Date().toISOString()} */\n\n`;

    // Combine the header and the body for the final output.
    const finalOutputContent = headerContent + fileBodyContent;

    await fs.promises.writeFile(OUTPUT_FILE, finalOutputContent);

    // Display the final summary in the console.
    console.log('\n✅ Success!');
    console.log(`Bundled ${sortedFiles.size} files into '${OUTPUT_FILE}'`);
    console.log(`   - Total Characters: ${formattedChars}`);
    console.log(`   - Estimated AI Tokens: ~${formattedTokens}`);
}

main().catch(err => {
    console.error('An unexpected error occurred:', err);
    process.exit(1);
});