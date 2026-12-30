// Política de privacidade pública. É o endereço informado no app da Meta (Política de privacidade) e, com
// #exclusao-de-dados, nas instruções de exclusão de dados. O texto descreve o que o código faz: ao mudar o que é
// recebido da Meta, por quanto tempo fica guardado ou quem recebe os dados, atualize aqui também.
import type { Metadata } from 'next'
import Link from 'next/link'
import type { ReactNode } from 'react'

export const metadata: Metadata = {
  title: 'Política de privacidade | OttoGestão',
  description: 'Como a OttoGestão coleta, usa, guarda e apaga dados pessoais, inclusive os recebidos do WhatsApp, do Instagram e do Messenger.',
}
export const dynamic = 'force-static'

const ATUALIZADA_EM = '30 de dezembro de 2026'
// Preencher antes de publicar: a Meta e a LGPD pedem que a empresa e o contato sejam identificados.
const RAZAO_SOCIAL = '59.441.581 Igor Bianch de Lima Silva'
const CNPJ = '59.441.581/0001-40'
const EMAIL = '[E-MAIL DE PRIVACIDADE]'

const SECOES: { id: string; titulo: string; corpo: ReactNode }[] = [
  { id: 'quem-somos', titulo: 'Quem somos', corpo: <>
    <p>A OttoGestão (“Otto”) é um sistema de gestão para empresas, com vendas, financeiro, notas fiscais, atendimento ao cliente e outros módulos. Ela é operada por {RAZAO_SOCIAL}, CNPJ {CNPJ}.</p>
    <p>Esta política vale para o site ottogestao.com.br, para o sistema e para as integrações com o WhatsApp, o Instagram e o Messenger. Temos dois papéis, conforme a Lei Geral de Proteção de Dados (LGPD):</p>
    <ul>
      <li><b>Controladora</b> dos dados de quem visita o site ou tem uma conta no Otto.</li>
      <li><b>Operadora</b> dos dados que as empresas clientes guardam no Otto, como os de seus consumidores e as conversas de atendimento. A empresa decide como usar esses dados, e nós os tratamos para prestar o serviço a ela.</li>
    </ul>
  </> },
  { id: 'dados', titulo: 'Quais dados tratamos', corpo: <ul>
    <li><b>Conta:</b> nome, e-mail, celular, como conheceu o Otto, empresa, permissões e dados de acesso. Se você entra com o Google, recebemos os dados básicos do seu perfil.</li>
    <li><b>Dados da empresa:</b> o que ela cadastra ou importa, como clientes, fornecedores, vendas, compras, lançamentos financeiros, notas fiscais e documentos. No módulo de clínicas, isso pode incluir dados de saúde de pacientes.</li>
    <li><b>Atendimento e vendas:</b> contatos, conversas, arquivos, anotações, etiquetas, negócios e respostas de formulários.</li>
    <li><b>Uso e segurança:</b> registros técnicos, como endereço IP, navegador, data e ações feitas no sistema.</li>
  </ul> },
  { id: 'meta', titulo: 'Dados recebidos da Meta', corpo: <>
    <p>Quando uma empresa conecta o WhatsApp, o Instagram ou o Messenger ao Otto, recebemos da Meta, conforme o canal:</p>
    <ul>
      <li>identificadores da conta, da página ou do número da empresa e o token de acesso;</li>
      <li>telefone, nome de perfil, nome de usuário ou identificador de quem fala com a empresa;</li>
      <li>mensagens, imagens, áudios, vídeos, documentos, localização enviada e reações, com data e situação de entrega e leitura;</li>
      <li>comentários nas publicações da empresa, respostas e menções em stories;</li>
      <li>o código do link ou do anúncio que iniciou a conversa, e os modelos de mensagem do WhatsApp com a situação da análise.</li>
    </ul>
    <p>Usamos esses dados para mostrar as conversas à equipe da empresa, enviar respostas, executar as automações e campanhas que ela configurou, organizar os contatos e gerar os relatórios dela.</p>
    <p><b>Não vendemos os dados recebidos da Meta nem os usamos para anunciar o Otto.</b> Uma empresa não tem acesso às conversas de outra. Não recebemos a senha do Facebook, do Instagram ou do WhatsApp de ninguém.</p>
    <p>A Meta também trata esses dados segundo a <a href="https://www.facebook.com/privacy/policy/">política de privacidade dela</a>.</p>
  </> },
  { id: 'uso', titulo: 'Para que usamos e com qual base legal', corpo: <ul>
    <li><b>Prestar o serviço</b>, dar suporte e administrar contas: execução de contrato.</li>
    <li><b>Cumprir obrigações</b> legais e fiscais e atender autoridades: obrigação legal.</li>
    <li><b>Proteger o sistema</b>, prevenir fraudes, corrigir falhas e melhorar o Otto: legítimo interesse.</li>
    <li><b>Enviar comunicações e medir anúncios:</b> consentimento ou legítimo interesse, conforme o caso.</li>
    <li><b>Dados guardados pelas empresas clientes:</b> cabe a cada empresa definir a base legal e informar as pessoas atendidas.</li>
  </ul> },
  { id: 'ia', titulo: 'Inteligência artificial', corpo: <>
    <p>Quando a empresa usa a inteligência artificial do atendimento, trechos da conversa, o nome e os campos do contato e a base de conhecimento da empresa são enviados à Anthropic, que fornece o modelo Claude. Isso serve para sugerir respostas, resumir conversas ou responder ao cliente em uma automação.</p>
    <p>A pessoa atendida pode pedir à empresa para falar com um atendente humano. Se um usuário conecta o Otto ao ChatGPT ou ao Claude, os dados que ele consultar por ali são enviados a esse serviço, que segue a própria política.</p>
  </> },
  { id: 'compartilhamento', titulo: 'Com quem compartilhamos', corpo: <>
    <p>Compartilhamos somente o necessário com:</p>
    <ul>
      <li><b>fornecedores do serviço:</b> Vercel (hospedagem), Supabase (banco de dados e arquivos), Clerk (login), Amazon Web Services (e-mail) e Anthropic (inteligência artificial);</li>
      <li><b>Meta</b>, para receber e enviar mensagens. Se a empresa conecta o WhatsApp por QR Code, as mensagens passam também por um servidor de conexão da Evolution API;</li>
      <li><b>integrações que a empresa ativa</b>, como lojas virtuais e plataformas de venda;</li>
      <li><b>órgãos fiscais e provedores de nota fiscal</b>, para emitir documentos;</li>
      <li><b>autoridades</b>, quando a lei exigir.</li>
    </ul>
    <p>Alguns fornecedores tratam dados fora do Brasil, inclusive nos Estados Unidos. Nesses casos, a transferência segue as regras da LGPD.</p>
  </> },
  { id: 'cookies', titulo: 'Cookies', corpo: <p>Usamos cookies necessários para manter você conectado e proteger a conta. Algumas páginas de divulgação usam o Pixel da Meta, que informa a visita à Meta para medir nossos anúncios. Você pode bloquear cookies no navegador, mas o login pode deixar de funcionar.</p> },
  { id: 'prazo', titulo: 'Por quanto tempo guardamos', corpo: <ul>
    <li><b>Conversas, contatos e arquivos:</b> até a empresa excluí-los ou pedir a exclusão.</li>
    <li><b>Token de acesso da Meta:</b> até a empresa desconectar ou excluir o canal. O histórico das conversas continua guardado quando ela apenas desconecta.</li>
    <li><b>Avisos técnicos recebidos da Meta:</b> os processados são apagados após 7 dias.</li>
    <li><b>Conta e dados da empresa:</b> enquanto a conta existir e, depois, até a exclusão ser pedida ou os dados deixarem de ser necessários.</li>
    <li><b>Documentos fiscais e registros exigidos por lei:</b> pelo prazo legal.</li>
  </ul> },
  { id: 'exclusao-de-dados', titulo: 'Como pedir a exclusão dos dados', corpo: <>
    <p><b>Se você conversou com uma empresa que usa o Otto</b> pelo WhatsApp, Instagram ou Messenger:</p>
    <ol>
      <li>Peça a exclusão à própria empresa ou escreva para <Email />, com o assunto “Exclusão de dados”.</li>
      <li>Informe o nome da empresa, o canal e o telefone ou nome de usuário que você usou. Não envie senhas.</li>
      <li>Podemos pedir uma confirmação de identidade. Se o pedido chegar a nós, vamos encaminhá-lo à empresa responsável e ajudá-la a cumpri-lo.</li>
    </ol>
    <p>A exclusão do contato apaga do atendimento o cadastro, as conversas, as mensagens, as anotações, os negócios e os arquivos ligados a ele.</p>
    <p><b>Se você é cliente do Otto:</b> em Canais, você pode desconectar um canal, o que apaga o token, ou excluí-lo, o que apaga também as conversas e os arquivos. Para excluir a conta inteira, escreva para <Email /> a partir do e-mail cadastrado.</p>
    <p>Respondemos em até 15 dias. Podemos manter o que a lei obriga a guardar, como documentos fiscais, e cópias de segurança até serem substituídas. Apagar os dados no Otto não apaga as mensagens guardadas pela Meta ou no aparelho das pessoas.</p>
  </> },
  { id: 'direitos', titulo: 'Seus direitos', corpo: <>
    <p>Pela LGPD, você pode pedir confirmação do tratamento, acesso, correção, portabilidade, anonimização, bloqueio ou exclusão dos dados. Também pode pedir informações sobre compartilhamento, opor-se a um tratamento, retirar o consentimento e solicitar a revisão de decisões automatizadas.</p>
    <p>Escreva para <Email />. Se os dados são de uma empresa que usa o Otto, o pedido pode ser feito direto a ela. Você também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD).</p>
  </> },
  { id: 'seguranca', titulo: 'Segurança', corpo: <p>Usamos conexão cifrada, controle de acesso por empresa e por função e verificação da assinatura dos avisos da Meta. Os tokens dos canais ficam cifrados. Nenhum sistema é totalmente imune a falhas. Se houver um incidente com risco relevante, avisaremos os afetados e a ANPD, conforme a lei.</p> },
  { id: 'menores', titulo: 'Crianças e adolescentes', corpo: <p>As contas do Otto são destinadas a maiores de 18 anos. Uma empresa que registra dados de crianças ou adolescentes, como pacientes de uma clínica, deve cumprir as regras da LGPD para esse caso.</p> },
  { id: 'mudancas', titulo: 'Mudanças nesta política', corpo: <p>Podemos atualizar este texto. A data no início mostra a versão atual, e mudanças importantes serão avisadas no sistema ou por e-mail.</p> },
  { id: 'contato', titulo: 'Contato', corpo: <p>Dúvidas e pedidos sobre dados pessoais: <Email />. Responsável: {RAZAO_SOCIAL}, CNPJ {CNPJ}.</p> },
]

function Email() {
  return EMAIL.includes('@') ? <a href={`mailto:${EMAIL}`}>{EMAIL}</a> : <b>{EMAIL}</b>
}

export default function PrivacidadePage() {
  return <main className="min-h-screen bg-white px-5 py-10 text-[#27272a] md:py-16">
    <div className="mx-auto max-w-[720px]">
      <Link href="/" className="text-[14px] font-medium text-[#52525b] hover:text-[#111]">← OttoGestão</Link>
      <h1 className="mt-8 text-[32px] font-semibold leading-tight tracking-[-0.02em] text-[#111] md:text-[40px]">Política de privacidade</h1>
      <p className="mt-3 text-[14px] text-[#71717a]">Atualizada em {ATUALIZADA_EM}</p>
      <nav aria-label="Seções" className="mt-8 border-y border-[#e4e4e7] py-5">
        <ol className="grid list-decimal gap-x-8 gap-y-1.5 pl-5 text-[14px] sm:grid-cols-2">
          {SECOES.map(s => <li key={s.id}><a className="hover:underline" href={`#${s.id}`}>{s.titulo}</a></li>)}
        </ol>
      </nav>
      {SECOES.map((s, i) => <section key={s.id} id={s.id} className="mt-10 grid scroll-mt-6 gap-3 break-words text-[16px] leading-[1.65] [&_a]:underline [&_a]:underline-offset-2 [&_ol]:grid [&_ol]:list-decimal [&_ol]:gap-2 [&_ol]:pl-5 [&_ul]:grid [&_ul]:list-disc [&_ul]:gap-2 [&_ul]:pl-5">
        <h2 className="text-[21px] font-semibold tracking-[-0.01em] text-[#111]">{i + 1}. {s.titulo}</h2>
        {s.corpo}
      </section>)}
    </div>
  </main>
}
