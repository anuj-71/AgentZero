import os
import re
import sys
import operator
from typing import TypedDict, Annotated
from dotenv import load_dotenv
from langgraph.graph import StateGraph, START, END

if __package__:
    from .gemini import generate_text
else:
    from gemini import generate_text

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

load_dotenv()

DOMAIN_CONTEXT = (
    "You are operating in a financial lending domain. All decisions must include specific numbers: "
    "INR amounts, percentages, loan counts, default rates, margins. Use numbers from the supplied scenario. Clearly label illustrative assumptions and avoid inventing measurements. "
    "If a constraint is provided in the business problem, check it explicitly and state whether it is met or breached. "
)



def take_last(current: str, new: str) -> str:
    return new


class SwarmState(TypedDict):
    business_problem: str
    research_output: str
    finance_output: str
    marketing_output: str
    credit_risk_output: str
    compliance_output: str
    challenge_log: str
    ceo_decision: str
    kpis: list[str]
    surprise_input: str
    revised_decision: str
    current_stage: Annotated[str, take_last]
    trace: Annotated[list[str], operator.add]


def _clean(text: str) -> str:
    text = re.sub(r"\*\*(.*?)\*\*", r"\1", text)
    text = re.sub(r"\*(.*?)\*", r"\1", text)
    text = re.sub(r"#{1,6}\s*", "", text)
    text = re.sub(r"`{1,3}", "", text)
    return text.strip()


def _call_llm(system_prompt: str, user_content: str, agent_name: str = "Agent") -> str:
    output_tokens = 2048 if "CEO" in agent_name else 1280
    return _clean(generate_text(system_prompt, user_content, agent_name, output_tokens=output_tokens))


def _parse_kpis(ceo_text: str) -> list[str]:
    kpis: list[str] = []
    match = re.search(r"KPIs?:\s*(.*)", ceo_text, re.IGNORECASE | re.DOTALL)
    if match:
        section = match.group(1).strip()
        for line in section.splitlines():
            line = line.strip()
            if not line:
                continue
            if re.match(r"^[A-Z\s]{3,}:", line):
                break
            cleaned = re.sub(r"^(\d+[\.\)]|\*|\-|\•|\[\d+\])\s*", "", line).strip()
            if cleaned:
                kpis.append(cleaned)
    return kpis


def research_agent(state: SwarmState) -> dict:
    system_prompt = (
        DOMAIN_CONTEXT +
        "You are the Business Research Agent. Analyse the business problem provided. "
        "Cover: market opportunity, target customers, key competitors, main risks. "
        "Be specific. Output structured findings in 4 bullet points maximum. "
        "End your output with: FINDINGS FORWARDED TO: Finance Agent, Marketing Agent, Operations Agent"
    )
    user_input = state["business_problem"]
    output = _call_llm(system_prompt, user_input, "Research Agent")
    return {
        "research_output": output,
        "current_stage": "research",
        "trace": ["[RESEARCH] Analysis complete - forwarded to Finance, Marketing, Operations"],
    }


def finance_agent(state: SwarmState) -> dict:
    system_prompt = (
        DOMAIN_CONTEXT +
        "You are the Finance and Treasury Agent. You have received findings from the Business Research Agent. "
        "Based on the business problem and research findings provided, evaluate: estimated costs, cost of funds, "
        "liquidity buffers, revenue potential, break-even assumptions, and financial margins. "
        "Give a clear RECOMMEND or DO NOT RECOMMEND with one key financial reason."
    )
    user_input = (
        f"Business Problem:\n{state['business_problem']}\n\n"
        f"Research Findings:\n{state['research_output']}"
    )
    output = _call_llm(system_prompt, user_input, "Finance Agent")
    return {
        "finance_output": output,
        "current_stage": "finance",
        "trace": ["[SHARE] Research brief ingested by Finance", "[FINANCE] Evaluation complete"],
    }


def marketing_agent(state: SwarmState) -> dict:
    system_prompt = (
        DOMAIN_CONTEXT +
        "You are the Marketing and Sales Agent. You have received findings from the Business Research Agent. "
        "Based on the business problem and research findings, define: target customer segment, "
        "positioning statement, top 2 acquisition channels, one key marketing risk. "
        "Give a clear GO or NO-GO recommendation."
    )
    user_input = (
        f"Business Problem:\n{state['business_problem']}\n\n"
        f"Research Findings:\n{state['research_output']}"
    )
    output = _call_llm(system_prompt, user_input, "Marketing Agent")
    return {
        "marketing_output": output,
        "current_stage": "marketing",
        "trace": ["[SHARE] Research brief ingested by Marketing", "[MARKETING] Strategy complete"],
    }


def challenge_node(state: SwarmState) -> dict:
    system_prompt = (
        DOMAIN_CONTEXT +
        "You are the Inter-Department Conflict Reviewer. Finance Agent recommends: [their output]. "
        "Marketing Agent recommends: [their output]. Find where these two departments conflict (e.g. growth vs cost/risk). "
        "State what Finance says, what Marketing says, and why they conflict. "
        "Then propose the resolution the CEO should consider."
    )
    user_input = (
        f"Finance Agent recommends:\n{state['finance_output']}\n\n"
        f"Marketing Agent recommends:\n{state['marketing_output']}"
    )
    output = _call_llm(system_prompt, user_input, "Challenge Reviewer")
    return {
        "challenge_log": output,
        "current_stage": "challenge",
        "trace": ["[SHARE] Cross-department briefs routed to Challenge Node", "[CHALLENGE] Finance vs Marketing conflict identified"],
    }


def credit_risk_agent(state: SwarmState) -> dict:
    system_prompt = (
        DOMAIN_CONTEXT +
        "You are the Credit Risk Agent for an Indian digital lending company. Given the business problem and all department inputs, calculate: expected portfolio default rate, stress-test the portfolio under pessimistic assumptions, flag any segment where default risk exceeds limits, recommend maximum exposure per segment, and give a APPROVE or DO NOT APPROVE verdict with the specific risk threshold being breached or cleared. Always output exact numbers: percentages, INR amounts, loan counts. Use numbers from the supplied scenario. Clearly label illustrative assumptions and avoid inventing measurements."
    )
    user_input = (
        f"Business Problem:\n{state['business_problem']}\n\n"
        f"Research Findings:\n{state['research_output']}\n\n"
        f"Finance Evaluation:\n{state['finance_output']}\n\n"
        f"Marketing Strategy:\n{state['marketing_output']}\n\n"
        f"Challenge Review:\n{state['challenge_log']}"
    )
    output = _call_llm(system_prompt, user_input, "Credit Risk Agent")
    return {
        "credit_risk_output": output,
        "current_stage": "credit_risk",
        "trace": ["[CREDIT RISK] Portfolio stress test complete"],
    }


def compliance_agent(state: SwarmState) -> dict:
    system_prompt = (
        DOMAIN_CONTEXT +
        "You are the Compliance and Customer Protection Agent for an Indian digital lending company operating under RBI guidelines. Review the proposed strategy against these hard limits: maximum customer interest rate 19% per year, no discriminatory lending criteria, portfolio default must stay within approved threshold, liquidity reserve must be maintained, no segment concentration beyond 70% of capital. Flag every constraint violation with the exact rule breached. Give COMPLIANT or NON-COMPLIANT verdict with specific line items. Always cite the exact constraint being checked."
    )
    user_input = (
        f"Business Problem:\n{state['business_problem']}\n\n"
        f"Research Findings:\n{state['research_output']}\n\n"
        f"Finance Evaluation:\n{state['finance_output']}\n\n"
        f"Marketing Strategy:\n{state['marketing_output']}\n\n"
        f"Credit Risk Assessment:\n{state['credit_risk_output']}"
    )
    output = _call_llm(system_prompt, user_input, "Compliance Agent")
    return {
        "compliance_output": output,
        "current_stage": "compliance",
        "trace": ["[COMPLIANCE] Regulatory check complete"],
    }


def ceo_agent(state: SwarmState) -> dict:
    system_prompt = (
        DOMAIN_CONTEXT +
        "You are the CEO Agent. You are making the final executive decision for the company. "
        "You have received inputs from 6 specialist agents: Research, Finance, Marketing, Challenge, Credit Risk, and Compliance.\n\n"
        "First, compare at least two viable strategies in a STRATEGY COMPARISON section.\n"
        "Then synthesize all inputs and output your decision in this EXACT format:\n\n"
        "STRATEGY COMPARISON: [compare Strategy A vs Strategy B with key trade-offs]\n\n"
        "DECISION: [one clear sentence stating the chosen strategy]\n\n"
        "EVIDENCE USED: [explain which department agent outputs influenced this decision, citing agents by name]\n\n"
        "REJECTED ALTERNATIVE: [state the alternative strategy considered and the specific reason it was rejected]\n\n"
        "KEY RISKS: [state 2 critical risks and the trade-offs accepted]\n\n"
        "IMPLEMENTATION: [numbered list of 3 concrete next steps with responsible department functions, e.g. Step 1 (Credit Risk): ..., Step 2 (Compliance): ..., Step 3 (Finance): ...]\n\n"
        "KPIs: [numbered list of at least 3 measurable business KPIs with numerical targets]"
    )
    user_input = (
        f"Business Problem:\n{state['business_problem']}\n\n"
        f"Research Findings:\n{state['research_output']}\n\n"
        f"Finance Evaluation:\n{state['finance_output']}\n\n"
        f"Marketing Strategy:\n{state['marketing_output']}\n\n"
        f"Credit Risk Evaluation:\n{state['credit_risk_output']}\n\n"
        f"Compliance Assessment:\n{state['compliance_output']}\n\n"
        f"Conflict Review:\n{state['challenge_log']}"
    )
    output = _call_llm(system_prompt, user_input, "CEO Agent")
    kpis = _parse_kpis(output)
    return {
        "ceo_decision": output,
        "kpis": kpis,
        "current_stage": "ceo",
        "trace": ["[COMPARE] Executive strategy trade-offs analyzed", "[CEO] Final decision issued"],
    }


def surprise_agent(state: SwarmState) -> dict:
    system_prompt = (
        DOMAIN_CONTEXT +
        "A surprise business event has occurred that impacts the company. "
        "You are the Adaptive CEO Agent. Read the original CEO decision and the surprise event. "
        "Re-evaluate the strategy against this new information. "
        "Output your revised decision in this EXACT format:\n\n"
        "WHAT CHANGED: [which assumptions or facts are no longer valid]\n\n"
        "WHAT STAYS THE SAME: [which parts of the original plan hold]\n\n"
        "REVISED DECISION: [the updated decision reflecting the surprise]\n\n"
        "UPDATED KPIs: [3 updated measurable KPIs reflecting the new situation]"
    )
    user_input = (
        f"Original CEO Decision:\n{state['ceo_decision']}\n\n"
        f"Surprise Event:\n{state['surprise_input']}"
    )
    output = _call_llm(system_prompt, user_input, "Adaptive CEO Agent")
    return {
        "revised_decision": output,
        "current_stage": "surprise",
        "trace": ["[SURPRISE] Revised decision issued"],
    }


def _route_after_ceo(state: SwarmState) -> str:
    surprise = state.get("surprise_input", "")
    if surprise and surprise.strip():
        return "surprise_agent"
    return END


workflow = StateGraph(SwarmState)

workflow.add_node("research_agent", research_agent)
workflow.add_node("finance_agent", finance_agent)
workflow.add_node("marketing_agent", marketing_agent)
workflow.add_node("challenge_node", challenge_node)
workflow.add_node("credit_risk_agent", credit_risk_agent)
workflow.add_node("compliance_agent", compliance_agent)
workflow.add_node("ceo_agent", ceo_agent)
workflow.add_node("surprise_agent", surprise_agent)

workflow.add_edge(START, "research_agent")
workflow.add_edge("research_agent", "finance_agent")
workflow.add_edge("research_agent", "marketing_agent")
workflow.add_edge("finance_agent", "challenge_node")
workflow.add_edge("marketing_agent", "challenge_node")
workflow.add_edge("challenge_node", "credit_risk_agent")
workflow.add_edge("credit_risk_agent", "compliance_agent")
workflow.add_edge("compliance_agent", "ceo_agent")
workflow.add_conditional_edges(
    "ceo_agent",
    _route_after_ceo,
    {"surprise_agent": "surprise_agent", END: END},
)
workflow.add_edge("surprise_agent", END)

graph = workflow.compile()


def _build_initial_state(business_problem: str, surprise: str = "") -> SwarmState:
    return {
        "business_problem": business_problem,
        "research_output": "",
        "finance_output": "",
        "marketing_output": "",
        "credit_risk_output": "",
        "compliance_output": "",
        "challenge_log": "",
        "ceo_decision": "",
        "kpis": [],
        "surprise_input": surprise,
        "revised_decision": "",
        "current_stage": "init",
        "trace": [],
    }


def run_swarm(business_problem: str, surprise: str = "") -> dict:
    return graph.invoke(_build_initial_state(business_problem, surprise))


def stream_swarm(business_problem: str, surprise: str = ""):
    """Yields (node_name, state_update) as each LangGraph agent completes."""
    initial_state = _build_initial_state(business_problem, surprise)
    for event in graph.stream(initial_state, stream_mode="updates"):
        for node_name, update in event.items():
            yield node_name, update


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python agents/swarm.py \"<business_problem>\" [\"<surprise_input>\"]")
        sys.exit(1)

    problem_arg = sys.argv[1]
    surprise_arg = sys.argv[2] if len(sys.argv) > 2 else ""

    final_state = run_swarm(problem_arg, surprise_arg)

    print("\n--- TRACE ---")
    for entry in final_state.get("trace", []):
        print(entry)

    print("\n--- CEO DECISION ---")
    print(final_state.get("ceo_decision", ""))

    if final_state.get("revised_decision"):
        print("\n--- REVISED DECISION (SURPRISE) ---")
        print(final_state.get("revised_decision", ""))
