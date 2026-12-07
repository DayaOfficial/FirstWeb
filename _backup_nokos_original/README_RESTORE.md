# Backup Fitur Nokos Asli (Sebelum Dinonaktifkan)

Folder ini berisi salinan 100% kode asli seluruh fitur Nokos sebelum dinonaktifkan sementara (disimpan dengan ekstensi `.bak` agar tidak bentrok dengan TypeScript / Next.js build).

## Daftar File yang Di-backup
- `lib/smscode.ts.bak` -> `lib/smscode.ts`
- `app/(store)/nokos/page.tsx.bak` -> `app/(store)/nokos/page.tsx`
- `app/api/nokos/catalog/route.ts.bak` -> `app/api/nokos/catalog/route.ts`
- `app/api/nokos/balance/route.ts.bak` -> `app/api/nokos/balance/route.ts`
- `app/api/nokos/order/route.ts.bak` -> `app/api/nokos/order/route.ts`
- `app/api/nokos/order/[id]/route.ts.bak` -> `app/api/nokos/order/[id]/route.ts`
- `app/api/nokos/order/[id]/cancel/route.ts.bak` -> `app/api/nokos/order/[id]/cancel/route.ts`
- `app/api/nokos/order/[id]/change/route.ts.bak` -> `app/api/nokos/order/[id]/change/route.ts`
- `app/api/nokos/order/[id]/finish/route.ts.bak` -> `app/api/nokos/order/[id]/finish/route.ts`
- `app/api/nokos/order/[id]/resend/route.ts.bak` -> `app/api/nokos/order/[id]/resend/route.ts`
- `app/api/nokos/webhook/route.ts.bak` -> `app/api/nokos/webhook/route.ts`
- `app/api/orders/create/route.ts.bak` -> `app/api/orders/create/route.ts`

## Cara Mengembalikan (Restore) Setelah Client Melunaskan Pembayaran
1. Jalankan klik dua kali `_backup_nokos_original\RESTORE_NOKOS.bat`, atau lewat PowerShell di folder project:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\_backup_nokos_original\RESTORE_NOKOS.ps1
   ```
2. Uji compile & deploy ulang:
   ```cmd
   npm run build
   ```
3. (Opsional) Setelah dipastikan normal kembali, Anda bisa menghapus folder `_backup_nokos_original`.
