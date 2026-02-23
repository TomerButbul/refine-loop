#!/usr/bin/env node
/**
 * Generates a benchmark report from result JSON files.
 * Usage: node build/bench/generate-report.js
 */

import { loadResults, generateReport } from "../src/report.js";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const resultsDir = join(__dirname, "results");

const results = loadResults(resultsDir);
const report = generateReport(results);
console.log(report);
