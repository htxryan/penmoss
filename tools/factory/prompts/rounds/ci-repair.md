## {{heading}}

{{what}} The failed jobs' last log lines:

{{logs}}

Fix the cause (never by weakening or skipping tests), commit, and write `.factory/result.json` again. The factory can't push changes under `.github/workflows/` (its GitHub App has no workflows permission, and the gate refuses them), so never edit those files. {{notThisBranch}} {{staleMain}}
