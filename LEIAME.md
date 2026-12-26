# Gastos da Viagem (PWA)

App de controle de gastos de viagem, para uso pessoal no iPhone. Sem backend; os dados ficam no IndexedDB do aparelho.

## Publicar no GitHub Pages
1. O código já está na branch `main` deste repositório.
2. No repositório: **Settings → Pages → Build and deployment → Source: Deploy from a branch**.
3. Branch **main**, pasta **/docs** → *Save*.
4. Aguarde ~1 min. O endereço será `https://<seu-usuario>.github.io/gastos-viagem/`.

## Instalar no iPhone
1. Abra o endereço **no Safari**.
2. Toque em Compartilhar → **Adicionar à Tela de Início** → *Adicionar*.
3. Abra pelo ícone novo. **Use sempre o app instalado**: os dados do Safari e os do app instalado são separados.
4. Se já lançou algo no Safari antes de instalar, esses dados não aparecem no app instalado (exporte/restaure o backup).

## Testar offline
1. Abra o app instalado com internet uma vez (isso grava o app no aparelho).
2. Ative o **Modo Avião**, feche o app (deslize para cima) e abra de novo.
3. Lance um gasto: deve funcionar normalmente. Feche e reabra: o gasto continua lá.

## Atualizar o app (sem perder dados)
Ao publicar uma versão nova, abra o app com internet: aparece a faixa **"Nova versão disponível → Atualizar"**. Os dados não são tocados.
Para o desenvolvedor: a cada release, aumente `VERSION` em `sw.js` **e** `APP_VERSION` em `js/version.js` (um teste confere). Mudou o formato dos dados? Aumente `DB_VERSION` e adicione a migração em `js/db.js`.

## Importar um cronograma
Cronograma > **Importar cronograma (.json)**. O arquivo traz as atividades (data, título, ícone, observações; valores são opcionais).
Só **adiciona**: nada existente é apagado, e atividades com a mesma data e título são ignoradas. Atividades sem valor previsto não entram na previsão até você preencher mínimo e máximo.
Formato (valores em centavos; `participants` omitido = as 3 pessoas):
```json
{ "app": "gastos-viagem", "kind": "cronograma", "schema": 1,
  "activities": [ { "date": "2026-12-05", "title": "Parque", "icon": "🎢", "notes": "obs", "min": 10000, "max": 30000 } ] }
```
**Não publique no repositório um cronograma real** (endereços, reservas): ele é importado pelo app e fica só no aparelho.

## Notas fiscais (sem custo, sem IA)
Gastos > **📷 Nota fiscal**: tire a foto ou escolha da galeria (ela é comprimida e fica só no aparelho) ou lance sem foto.
A foto é só referência: **você digita** os itens, impostos, descontos e gorjeta na tela de revisão. Não há leitura automática, API paga, chave ou servidor.
- Cada item é atribuído a uma ou mais pessoas (o app não adivinha) e pode ser dividido por quantidade.
- Impostos adicionados, descontos e gorjeta são rateados proporcionalmente; imposto marcado como "já incluído" não é somado de novo.
- Só confirma se as partes fecharem com o total impresso. Uma nota gera **um único gasto**; avisa se houver gasto na mesma data com o mesmo valor.
- Moeda da nota diferente da viagem: você informa o valor convertido.
- Notas **pendentes** ainda não entram no saldo. **O backup não inclui as fotos**, só os dados.

## Calculadora de gorjeta
Gastos > **🧮 Calcular gorjeta** (e o botão **🧮 Calcular gorjeta** dentro da nota). Digite o valor da conta que entregaram (com imposto) e, se quiser, o imposto: o app mostra 3 opções (padrão **18%, 20% e 25%**) com a gorjeta e o total a pagar.
Por padrão calcula sobre o valor **antes do imposto**; desmarque para calcular sobre a conta inteira. Os percentuais podem ser mudados em "Mudar os percentuais" (ficam salvos só neste aparelho, fora do backup).
**Criar nota com esta gorjeta** já abre a nota com a gorjeta, o total e o imposto preenchidos; falta só digitar os itens.
Não existe percentual obrigatório nos EUA; confira se a conta já tem "gratuity" ou "service charge".

## Planejamento de gastos por dia
Cronograma > **📅 Planejar gastos por dia**. O app pega o **saldo atual**, tira uma **reserva de segurança** (padrão 10%) e o custo das atividades que ainda faltam (cenário mínimo, médio ou máximo; padrão máximo) e reparte a **sobra para gastos livres** (refeições, transporte, compras...) pelos dias, conforme o **peso** de cada um (0×, ½×, 1×, 1½×, 2×).
**Teto do dia** = atividades do dia + parte dos gastos livres. Começa amanhã (ou hoje, se marcar). Dia só de descanso/retorno vem sugerido com ½×.
O plano se recalcula sozinho a cada gasto lançado e aparece também nos cards de dia e no Painel. As configurações entram no backup.

## Análise dos seus gastos e estimativa
Cronograma > **📈 Analisar meus gastos e estimar**. Tudo é calculado no aparelho, com o que foi lançado; nada é enviado.
Cada dia já encerrado recebe um **tipo** (parque, compras, jogo/evento, passeio, viagem, descanso, sem atividade) pelas atividades do cronograma. O app mostra a média, o menor e o maior dia de cada tipo e em que categorias o dinheiro vai, e **estima cada dia futuro pela média dos dias parecidos** (sem dia parecido, usa a média geral). Compara a estimativa com o teto do planejamento e projeta o saldo ao fim da viagem. Hospedagem não entra na média. A faixa só aparece com 2 ou mais dias do tipo.
Para a estimativa ser útil, lance os gastos de cada dia e mantenha as atividades do cronograma.
**Quanto posso gastar:** logo abaixo do gráfico (e no Painel, para o próximo dia) o app mostra, para cada dia futuro, o evento, quanto vocês **costumam gastar** e quanto **podem gastar**: o saldo menos a reserva, dividido entre os dias na proporção do histórico de cada tipo de dia. Os valores somam exatamente o disponível.
No gráfico, a **linha azul** liga o **gasto planejado por dia** (o "pode gastar", com o valor escrito em cada ponto) e a linha tracejada escura liga o **teto do plano**. Os botões "Por dia, mostrar" ligam e desligam cada série (a escolha fica salva só neste aparelho). As barras de "planejado (mín. a máx.)" só existem para atividades com valor previsto.
A estimativa também aparece na **linha do tempo**: um losango roxo por dia futuro (com a faixa observada, quando houver), um traço do **teto do plano** e uma linha pontilhada do **saldo no ritmo estimado**. Ao tocar num dia, o painel mostra a estimativa, o teto e o saldo previsto.

## Revisão diária: fechar o dia
O app **não consegue rodar sozinho à noite com o app fechado** (limite do iOS). Por isso a revisão acontece de duas formas:
- **🌙 Fechar o dia** (Painel e Cronograma): compara o que vocês gastaram hoje com o que estava previsto, geral e **por categoria**, mostra como as estimativas dos próximos dias mudaram (antes → depois) e passa a usar hoje no histórico. Dá para reabrir o dia.
- **Revisão de ontem**: no primeiro acesso de cada dia o app mostra um quadro com o previsto × real de ontem e já recalcula os próximos dias. Quem fecha o dia não vê esse quadro no dia seguinte.
O app guarda uma "foto" das estimativas no primeiro acesso de cada dia (as últimas 40) para poder comparar. Isso é só cache e **não entra no backup**. A estimativa em si é sempre recalculada do zero ao abrir o app, e cada estimativa é dividida por categoria (alimentação, compras, passeios...).

## Lançamento rápido
No topo do **Painel**: digite o valor, confira a **atividade de hoje** (vem sugerida pelo cronograma) e a categoria, e toque em **Salvar gasto**. A data é a de hoje e o valor é dividido igualmente entre as pessoas marcadas (começam as 3). Para outra data, divisão por valores, loja ou descrição, use **+ Novo gasto**.

## Categorias
Alimentação, Transporte, **Pedágio**, **Estacionamento**, Hospedagem, Compras, Passeios e ingressos, Saúde e Outros. Transporte fica para aluguel de carro, combustível e Uber; pedágio e estacionamento têm categoria própria. Gastos já lançados não mudam; para reclassificar um deles, abra e troque a categoria.

## Relatório por pessoa e gráfico dia a dia
Painel ou Gastos > **📄 Relatório por pessoa e gráfico**. Mostra o **consumo de cada pessoa** (a parte dela em cada gasto; o app não registra quem pagou): total, percentual, média por dia, dia mais caro, categorias e maiores gastos; uma tabela de categoria × pessoa; e um gráfico com o **gasto de cada dia empilhado por pessoa** e a **evolução acumulada** (uma linha por pessoa e uma do total). Toque num dia para ver os gastos dele.
**Compartilhar resumo** envia um texto; **Exportar planilha (CSV)** gera um arquivo (separador ";" e vírgula decimal, abre no Excel/Numbers) com cada gasto e a parte de cada pessoa. Hospedagem e todas as categorias entram no relatório.

O **Lançamento rápido** (valor, atividade de hoje, categoria e quem consumiu) aparece no topo do **Painel** e também no topo da aba **Gastos**; o que você digita num deles fica guardado se você trocar de aba.

## Conferir com o banco
Na aba **Gastos**, cada gasto tem um **círculo** à esquerda. Toque nele para marcar o gasto como conferido: a linha muda de cor (verde). Toque de novo para voltar à cor original. Só muda a cor, nada mais; tocar no resto da linha continua abrindo o gasto para editar. No topo da lista há o contador "Conferidos com o banco: X de N". A marcação fica salva, não se perde ao editar o gasto e entra no backup.

## Backup
Ajustes → **Exportar backup**: salve o `.json` em Arquivos/iCloud. Restaurar valida o arquivo e pede confirmação antes de sobrescrever. Faça um backup antes e depois da viagem.

## Testes (no computador)
- `npm test` — cálculos, divisões, datas, backup e consistência do PWA.
- `NODE_PATH=$(npm root -g) node tests/e2e-smoke.cjs` — fluxo da Fase 1 no Chromium (precisa do Playwright).
- `NODE_PATH=$(npm root -g) node tests/e2e-rapido-gastos.cjs` — lançamento rápido na aba Gastos.
- `NODE_PATH=$(npm root -g) node tests/e2e-conferencia.cjs` — marcação de conferência com o banco.
- `NODE_PATH=$(npm root -g) node tests/e2e-relatorio.cjs` — relatório por pessoa e gráfico.
- `NODE_PATH=$(npm root -g) node tests/e2e-rapido.cjs` — lançamento rápido do Painel.
- `NODE_PATH=$(npm root -g) node tests/e2e-revisao.cjs` — fechar o dia e revisão de ontem.
- `NODE_PATH=$(npm root -g) node tests/e2e-analise.cjs` — análise e estimativa de gastos.
- `NODE_PATH=$(npm root -g) node tests/e2e-plano.cjs` — planejamento diário.
- `NODE_PATH=$(npm root -g) node tests/e2e-gorjeta.cjs` — calculadora de gorjeta.
- `NODE_PATH=$(npm root -g) node tests/e2e-notas.cjs` — notas fiscais (dados fictícios).
- `NODE_PATH=$(npm root -g) node tests/e2e-valores.cjs` — tela "Definir valores" (dados fictícios).
- `NODE_PATH=$(npm root -g) node tests/e2e-cronograma.cjs` — importação, ícones e linha do tempo (dados fictícios).
- `NODE_PATH=$(npm root -g) node tests/e2e-fase2.cjs` — Fase 2 e atualização da v1 para a v2 com dados gravados.
