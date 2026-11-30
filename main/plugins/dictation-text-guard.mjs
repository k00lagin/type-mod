/**
 * Prevents Type from persisting dictation/transcript text files on disk
 * (src/helpers/dictationTextFiles.js & src/helpers/markdownMirror.js)
 * when config.privacy.disableDictationTextFiles is enabled (ON by default).
 */

export function createDictationTextGuardPlugin() {
  return {
    id: "dictation-text-guard",
    name: "Dictation Text Files Guard",
    version: "0.1.0",
    description:
      "Disables saving dictation transcriptions as plain text files (dictation-text/*.txt) on disk by default.",

    setup({ config, cjs }) {
      function isTextSavingDisabled() {
        return config.get().privacy?.disableDictationTextFiles !== false;
      }

      console.log(
        `[TypeMod] Dictation text files guard: disableDictationTextFiles=${isTextSavingDisabled()}`
      );

      cjs.addModuleHook({
        id: "dictation-text-files-guard",
        match: /\/src\/helpers\/dictationTextFiles\.js$/i,
        transform(modExports) {
          if (!modExports || typeof modExports !== "object") return modExports;

          const DictationTextStore = modExports.DictationTextStore;
          if (DictationTextStore?.prototype) {
            const proto = DictationTextStore.prototype;

            if (typeof proto.runWrite === "function") {
              const origRunWrite = proto.runWrite;
              proto.runWrite = function patchedRunWrite(operation) {
                if (!this._acceptingWrites) {
                  return origRunWrite.call(this, operation);
                }
                if (isTextSavingDisabled()) {
                  return Promise.resolve({ skipped: true, reason: "disabled-by-mod" });
                }
                return origRunWrite.call(this, operation);
              };
            }

            if (typeof proto._saveText === "function") {
              const origSaveText = proto._saveText;
              proto._saveText = async function patchedSaveText(options) {
                if (isTextSavingDisabled()) {
                  return { skipped: true, reason: "disabled-by-mod" };
                }
                return origSaveText.call(this, options);
              };
            }

            if (typeof proto._replaceText === "function") {
              const origReplaceText = proto._replaceText;
              proto._replaceText = async function patchedReplaceText(options) {
                if (isTextSavingDisabled()) {
                  return { skipped: true, reason: "disabled-by-mod" };
                }
                return origReplaceText.call(this, options);
              };
            }

            if (typeof proto.recover === "function") {
              const origRecover = proto.recover;
              proto.recover = function patchedRecover() {
                if (isTextSavingDisabled()) {
                  this._writeError = null;
                  return Promise.resolve();
                }
                return origRecover.call(this);
              };
            }
          }

          if (typeof modExports.writeDictationText === "function") {
            const origWrite = modExports.writeDictationText;
            modExports.writeDictationText = async function patchedWriteDictationText(options) {
              if (isTextSavingDisabled()) {
                return { skipped: true, reason: "disabled-by-mod" };
              }
              return origWrite.call(this, options);
            };
          }

          if (typeof modExports.replaceDictationText === "function") {
            const origReplace = modExports.replaceDictationText;
            modExports.replaceDictationText = async function patchedReplaceDictationText(options) {
              if (isTextSavingDisabled()) {
                return { skipped: true, reason: "disabled-by-mod" };
              }
              return origReplace.call(this, options);
            };
          }

          return modExports;
        }
      });

      cjs.addModuleHook({
        id: "markdown-mirror-transcript-guard",
        match: /\/src\/helpers\/markdownMirror\.js$/i,
        transform(mirror) {
          if (!mirror || typeof mirror.writeTranscript !== "function") return mirror;
          const origWriteTranscript = mirror.writeTranscript;
          mirror.writeTranscript = function patchedWriteTranscript(note, folderName, speakerMappings) {
            if (isTextSavingDisabled()) {
              return;
            }
            return origWriteTranscript.call(this, note, folderName, speakerMappings);
          };
          return mirror;
        }
      });
    }
  };
}
