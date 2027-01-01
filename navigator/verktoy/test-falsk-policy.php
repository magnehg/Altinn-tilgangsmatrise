<?php
/** Svarene fra Altinn for policyen til én tjeneste, laget av reglene slik bygg-data-lib.php lagrer dem. Brukes av testene. */
declare(strict_types=1);

/** policy/rules: én regel per handling og subjekt, uten sikkerhetsnivåene (de finnes bare i policyfilen). */
function falske_regler(array $regler): string
{
    $liste = [];
    foreach ($regler as $nokkel => $handlinger) {
        [$type, $verdi] = explode(':', (string) $nokkel, 2);
        foreach ($type === 'niva' ? [] : $handlinger as $h) {
            $liste[] = ['action' => ['value' => $h], 'subject' => [['type' => 'urn:altinn:' . $type, 'value' => $verdi]]];
        }
    }
    return (string) json_encode($liste, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}

/** Policyfilen (XACML): én Rule per regel, med subjektet og handlingen i hver sin AnyOf, og nivåene som ObligationExpression. */
function falsk_policy(array $regler): string
{
    $treff = static fn(string $kat, string $id, string $v): string => '<x:AnyOf><x:AllOf><x:Match><x:AttributeValue>' . htmlspecialchars($v, ENT_XML1)
        . '</x:AttributeValue><x:AttributeDesignator AttributeId="' . $id . '" Category="' . $kat . '"/></x:Match></x:AllOf></x:AnyOf>';
    $ut = '<?xml version="1.0"?><x:Policy xmlns:x="urn:oasis:names:tc:xacml:3.0:core:schema:wd-17">';
    foreach (json_decode(falske_regler($regler), true) as $r) {
        $ut .= '<x:Rule Effect="Permit"><x:Target>' . $treff('urn:oasis:names:tc:xacml:1.0:subject-category:access-subject', $r['subject'][0]['type'], $r['subject'][0]['value'])
            . $treff('urn:oasis:names:tc:xacml:3.0:attribute-category:action', 'urn:oasis:names:tc:xacml:1.0:action:action-id', $r['action']['value']) . '</x:Target></x:Rule>';
    }
    $ut .= '<x:ObligationExpressions>';
    foreach (['bruker' => '', 'eier' => '-org', 'system' => '-systemuser'] as $hvem => $hale) {
        if (isset($regler["niva:$hvem"])) {
            $ut .= '<x:ObligationExpression ObligationId="o" FulfillOn="Permit"><x:AttributeAssignmentExpression AttributeId="a" Category="urn:altinn:minimum-authenticationlevel'
                . $hale . '"><x:AttributeValue DataType="http://www.w3.org/2001/XMLSchema#integer">' . $regler["niva:$hvem"][0] . '</x:AttributeValue></x:AttributeAssignmentExpression></x:ObligationExpression>';
        }
    }
    return $ut . '</x:ObligationExpressions></x:Policy>';
}
