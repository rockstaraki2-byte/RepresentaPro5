# Issue #17: frete por m³

## Esta versão

`opcaoFrete: 'por_m3'` registra a modalidade de preço. O operador informa manualmente o valor que será aplicado ao pedido; esse valor é persistido em `valorFrete` e também em `valorFreteManual`. A cópia mostra o modo escolhido, a modalidade FOB/CIF já existente e o mesmo valor monetário. Nenhum volume ou tarifa é presumido ou calculado.

## Evolução planejada

- `freteTarifaPorM3`: tarifa em R$/m³;
- `freteVolumeM3`: volume em m³;
- `valorFrete`: total efetivamente aplicado e exibido;
- `valorFreteManual`: valor informado manualmente, preservado separadamente.

Quando cálculo automático for aprovado, os campos de tarifa e volume podem ser adicionados ao mesmo grupo visual condicional de frete por m³, junto ao campo de valor manual. A conversão deverá preencher o total aplicado sem sobrescrever o valor manual anterior. Pedidos existentes mantêm os campos futuros ausentes.
