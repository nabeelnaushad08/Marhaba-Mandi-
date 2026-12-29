import { CREDIT } from '../shared/credit';

/** The line inside the system and on the ordering pages. */
export const Credit = ({ className = '' }: { className?: string }) => <p className={'credit ' + className}>Copyright © {new Date().getFullYear()} <a href={CREDIT.site} target="_blank" rel="noreferrer">ZENTHOZ</a>. Designed and developed by ZENTHOZ.</p>;
