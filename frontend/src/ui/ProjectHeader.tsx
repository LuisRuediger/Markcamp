import { ptBR } from './i18n/pt-BR'
import { Logo } from './icons'

// The header card's content, one for the map and the Lista (decision II1 of slice F5-3b): the
// logo, "MarkCamp", and the project line. The h1 is the project line, so a screen reader says
// which project the screen is; "MarkCamp" is the brand's text, drawn as the title was. Only the
// content: each screen owns the card's element (.app-header), the map to measure it and to swap
// it for the New site hint.

interface ProjectHeaderProps {
  projectName: string
  siteCount: number
}

function ProjectHeader({ projectName, siteCount }: ProjectHeaderProps) {
  return (
    <>
      <Logo />
      <div className="app-header__text">
        <p className="app-header__brand">{ptBR.appTitle}</p>
        <h1 className="app-header__project">
          {projectName} · {ptBR.map.siteCount(siteCount)}
        </h1>
      </div>
    </>
  )
}

export default ProjectHeader
