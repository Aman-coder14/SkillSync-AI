import { loader } from "@monaco-editor/react";
import * as monaco from "../node_modules/monaco-editor/esm/vs/editor/editor.api.js";
import "../node_modules/monaco-editor/esm/vs/languages/definitions/cpp/register.js";
import "../node_modules/monaco-editor/esm/vs/languages/definitions/java/register.js";
import "../node_modules/monaco-editor/esm/vs/languages/definitions/python/register.js";
import editorWorker from "../node_modules/monaco-editor/esm/vs/editor/editor.worker.js?worker";

self.MonacoEnvironment = {
    getWorker() {
        return new editorWorker();
    }
};

loader.config({ monaco });
