import { AmendmentInput } from '../core/ast/types';

export interface DemoCase {
  id: string;
  name: string;
  description: string;
  initialText: string;
  amendments: AmendmentInput[];
}

export const DEMO_CASES: DemoCase[] = [
  {
    id: 'norma-nova',
    name: 'PL de Norma Nova (Transparência Ativa + 4 Emendas)',
    description:
      'Proposição completa conforme LC 95/98 com emenda modificativa, substituição de expressão, aditiva e supressiva.',
    initialText: `PROJETO DE LEI Nº 42, DE 2026

Institui o Programa Municipal de Transparência Ativa de Dados Abertos e dá outras providências.

A CÂMARA MUNICIPAL decreta:

CAPÍTULO I
DISPOSIÇÕES PRELIMINARES

Art. 1º Esta Lei institui o Programa Municipal de Transparência Ativa de Dados Abertos no âmbito da administração pública direta e indireta.

Art. 2º O Programa observará os seguintes princípios:
I – publicidade como preceito geral e sigilo como exceção;
II – divulgação em formatos abertos e legíveis por máquina;
III – atualização periódica dos conjuntos de dados.

Art. 3º Compete ao órgão central de controle interno coordenar a execução do Programa.
§ 1º O órgão central publicará relatório anual de conformidade.
§ 2º Os órgãos setoriais indicarão responsável técnico no prazo de trinta dias.

Art. 4º O descumprimento do disposto no art. 3º desta Lei sujeitará o gestor às sanções administrativas cabíveis.

Art. 5º Esta Lei entra em vigor na data de sua publicação.

Sala das Sessões, 10 de março de 2026.`,
    amendments: [
      {
        id: 'demo-em-1',
        label: 'Emenda nº 1 (Modificativa)',
        rawText:
          'Dê-se ao inciso II do art. 2º a seguinte redação:\n"divulgação em formatos abertos, acessíveis e legíveis por máquina;"',
      },
      {
        id: 'demo-em-2',
        label: 'Emenda nº 2 (Substituição de expressão)',
        rawText:
          'Substitua-se a expressão "trinta dias" por "sessenta dias" no § 2º do art. 3º.',
      },
      {
        id: 'demo-em-3',
        label: 'Emenda nº 3 (Aditiva)',
        rawText:
          'Acrescente-se após o § 2º do art. 3º:\n§ 3º O relatório anual ficará disponível em portal público de livre acesso.',
      },
      {
        id: 'demo-em-4',
        label: 'Emenda nº 4 (Supressiva)',
        rawText: 'Suprima-se o art. 4º.',
      },
    ],
  },
  {
    id: 'alteracao-art12',
    name: 'PL Alterador de Lei Vigente (Art. 12 LC 95/98)',
    description:
      'Proposição com blocos entre aspas, (NR), sufixo alfabético Art. 11-A e vacância do Art. 8º, § 2º.',
    initialText: `PROJETO DE LEI Nº 108, DE 2026

Altera a Lei nº 12.527, de 18 de novembro de 2011, para dispor sobre prazos de resposta a pedidos de informação.

O CONGRESSO NACIONAL decreta:

Art. 1º A Lei nº 12.527, de 18 de novembro de 2011, passa a vigorar com as seguintes alterações:
"Art. 11. O órgão ou entidade pública deverá autorizar ou conceder o acesso imediato à informação disponível.
§ 1º Não sendo possível conceder o acesso imediato, o órgão deverá responder em prazo não superior a quinze dias.
§ 2º (revogado) (NR)"
"Art. 11-A. Os pedidos formulados por meio eletrônico receberão protocolo automático. (NR)"

Art. 2º Esta Lei entra em vigor após decorridos noventa dias de sua publicação oficial.`,
    amendments: [
      {
        id: 'demo-alt-1',
        label: 'Emenda nº 1 (Prazo no § 1º do Art. 11)',
        rawText:
          'Substitua-se a expressão "quinze dias" por "dez dias" no § 1º do art. 11.',
      },
      {
        id: 'demo-alt-2',
        label: 'Emenda nº 2 (Vacância no Art. 2º)',
        rawText:
          'Substitua-se a expressão "noventa dias" por "cento e oitenta dias" no art. 2º.',
      },
    ],
  },
];
