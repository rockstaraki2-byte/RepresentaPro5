# RepresentaPRO: ativação das correções de segurança

As novas regras e o novo fluxo de autenticação são incompatíveis com a versão atual do app. Não publique só o arquivo de regras nem só o frontend. Faça a ativação em uma janela coordenada, após preparar os dados abaixo.

## Preparação dos dados atuais

1. Configure Application Default Credentials de uma conta administrativa do Firebase e rode a auditoria somente leitura:

   ```sh
   npm run audit:firestore-tenants -- --project=representapro-b84c3
   ```

2. Resolva os registros sem `empresaRepresentacaoId`, vínculos para empresas inexistentes, IDs de empresa inconsistentes, usuários inválidos e e-mails duplicados ou fora de minúsculas. Não atribua tenant ou dono de pedido por suposição. Para pedidos antigos sem `createdByUserId`, use uma associação revisada com o administrador da empresa.
3. Faça a limpeza dos campos sensíveis no Firestore:

   ```sh
   npm run cleanup:firestore-secrets -- --project=representapro-b84c3
   npm run cleanup:firestore-secrets -- --project=representapro-b84c3 --apply
   ```

   O primeiro comando é dry-run. O segundo apaga somente `senha`, `gmailUser` e `gmailAppPass` nos documentos de `usuarios` e `empresas`; ele não altera hashes nem contas do Firebase Authentication.
4. Rode a auditoria novamente. Antes de ativar as regras, `missingTenantLinks`, `unknownTenantLinks`, `companyIdMismatches`, `invalidCompanyRecords`, `invalidBusinessRecords`, `invalidMetaIds`, `missingOrderOwners`, `unrecognizedOrderOwners`, `invalidUsers`, `nonNormalizedEmails`, `duplicateNormalizedEmails` e `documentsWithLegacySecrets` precisam estar em zero, salvo exceções revisadas e documentadas.

## Exceções aprovadas para esta ativação

- A ativação foi autorizada sem backup do Firestore. O projeto não tem faturamento habilitado, então não foi possível criar um bucket para exportação. Exclusões feitas durante a preparação não terão esse caminho de restauração.
- Os campos `gmailUser` e `gmailAppPass` foram removidos dos documentos. A rotação/revogação das senhas de app no Google não foi feita e foi autorizada como pendência ignorada nesta ativação; elas podem continuar válidas fora do Firestore.
- `usuarios/usr-raul` permanece sem tenant e com e-mail inválido conforme orientação do responsável. O perfil continua armazenado, mas não terá acesso pelo novo fluxo até ser corrigido. O campo legado `senha` é removido junto com os demais segredos.

## Configuração de autenticação e navegador

- Os provedores Email/Senha e Google foram habilitados com `firebase deploy --only auth`; o domínio `representa-pro5.vercel.app` está autorizado no Firebase Authentication.
- Confirme que a conta do administrador do sistema é `rockstaraki2@gmail.com` e usa uma conta Google verificada. Esse endereço está vinculado às regras de acesso global.
- Instrua cada pessoa cadastrada a abrir o app, escolher **Criar acesso do convite**, criar uma senha e confirmar o endereço. Para quem já tem conta no Firebase Authentication, use **Esqueci minha senha**.
- Cada representante precisa entrar online pelo menos uma vez neste build e aguardar o carregamento dos dados antes de depender do acesso offline. A sessão e uma cópia local dos dados ficam persistidas no aparelho; orientar o uso apenas em dispositivo confiável e a saída da conta ao compartilhar o aparelho.
- O cache offline fica no armazenamento local do navegador e não é criptografado pela aplicação. Enquanto estiver sem rede, o dispositivo não consegue descobrir que uma conta ou permissão foi revogada; ao reconectar, as regras do Firestore voltam a validar leituras e gravações. Revisar alterações pendentes que forem rejeitadas pelo servidor.
- Restrinja a API key pública do Firebase aos domínios de produção e às APIs Firebase necessárias. A chave web não é uma credencial de autorização.
- Configure Firebase App Check com reCAPTCHA v3 e defina `VITE_FIREBASE_APPCHECK_SITE_KEY` no build de produção. O código ativa App Check quando essa variável existe; a exigência no projeto precisa ser habilitada depois de validar as métricas de tráfego.

## Publicação coordenada

1. Conclua a revisão do PR e confirme lint, build e testes das regras no emulador.
2. Confirme que não há gravações pendentes na versão antiga. A nova versão mantém o app shell e os arquivos estáticos em cache para abrir sem rede, e usa o cache persistente do Firestore para mostrar os últimos dados carregados e enfileirar alterações offline. Ao voltar a conexão, o Firestore sincroniza a fila; conflitos no mesmo documento seguem a política de última gravação prevalecer. O botão **Sair** exige conexão, aguarda gravações pendentes e limpa o cache local; não limpe os dados do navegador enquanto houver alterações aguardando sincronização.
3. Publique os índices de `firestore.indexes.json` e aguarde a criação ficar pronta. Em uma janela de manutenção, publique a nova versão do frontend e aplique `firestore.rules` no projeto `representapro-b84c3`:

   ```sh
   firebase deploy --only firestore:indexes --project representapro-b84c3
   firebase deploy --only firestore:rules --project representapro-b84c3
   ```

   Aplique as regras imediatamente após publicar o frontend. Versões antigas serão bloqueadas quando as regras entrarem; usuários verão indisponibilidade até carregarem o frontend novo e criarem/confirmarem o acesso.
4. Valide login, leitura de cada tenant, criação de pedido, cadastro de cliente, edição de permissões e bloqueio de outro tenant com contas reais de teste. Mantenha um plano de restauração das regras e do build.

A ativação desta PR foi concluída em 2026-10-21: frontend em `https://representa-pro5.vercel.app`, índices prontos, regras publicadas e provedores de autenticação habilitados. A validação ponta a ponta com contas reais permanece pendente.

## Política da issue #25 — e-mail e PDF do pedido

- O cliente envia somente o identificador do pedido, a modalidade de destinatário e os campos de assunto/mensagem. A função autenticada carrega o pedido, cliente, representada e empresa autorizados e gera o PDF no servidor com o gerador visual já usado pela cópia de pedido. Bytes de PDF enviados pelo cliente são rejeitados.
- O download manual usa uma rota autenticada separada que gera o mesmo PDF a partir dos registros canônicos. Abrir `mailto` e baixar o arquivo não alteram o pedido; somente a confirmação explícita do usuário após o envio manual grava a etiqueta.
- Somente Vercel com `VERCEL=1`, `VERCEL_ENV=production` e `NODE_ENV=production` pode selecionar Gmail. Preview, teste, desenvolvimento e emulador não podem selecionar Gmail. O modo de emulador exige Firestore/Auth locais, projeto `demo-*` e `REPRESENTAPRO_SMTP_SIMULATOR=true`; o host SMTP é fixo em `127.0.0.1`. Sem a flag do simulador, o fluxo falha antes da reserva persistente e sem criar transporte.
- Política de falha: uma reserva persistida permanece idempotente por 24 horas depois da última tentativa. Em `EAUTH`/534, a recusa é definitiva e a interface oferece o caminho manual; em falhas SMTP sem confirmação, o resultado é incerto e a interface orienta conferir **Enviados** antes de prosseguir manualmente. Nenhuma falha dispara reenvio automático. A confirmação manual só registra a ação após confirmação explícita.
- Esta alteração requer revisão e homologação isolada antes de qualquer publicação ou configuração de credenciais. Nenhuma credencial de Gmail é configurada por este candidato. `/api/cnpj/:cnpj` e `/api/gemini/generate` continuam fora deste escopo.
