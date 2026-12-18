import {syncOperationalBackup} from "../src/server/outbox/operational-backup-worker";
syncOperationalBackup().catch(()=>{console.error("BACKUP_SYNC_FAILED");process.exitCode=1;});
