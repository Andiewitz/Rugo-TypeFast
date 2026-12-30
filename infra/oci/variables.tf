variable "region" {
  type = string
}

variable "name" {
  type    = string
  default = "rugo"
}

variable "compartment_id" {
  type = string
}

variable "vcn_id" {
  type = string
}

variable "subnets" {
  description = "Distinct regional subnet OCIDs. Only edge may be public."
  type = object({
    endpoint = string
    workers  = string
    pods     = string
    edge     = string
  })
  validation {
    condition     = length(distinct(values(var.subnets))) == 4
    error_message = "Use separate endpoint, worker, pod and edge subnets."
  }
}

variable "availability_domains" {
  description = "Tenancy-specific domain names for worker placement."
  type        = set(string)
  validation {
    condition     = length(var.availability_domains) > 0 && alltrue([for ad in var.availability_domains : trimspace(ad) != ""])
    error_message = "At least one availability domain is required."
  }
}

variable "service_cidr" {
  description = "Non-overlapping IPv4 Kubernetes Service range."
  type        = string
  default     = "10.96.0.0/16"
  validation {
    condition     = can(cidrnetmask(var.service_cidr)) && try(tonumber(split("/", var.service_cidr)[1]) >= 12, false)
    error_message = "Supply a valid IPv4 Service subnet, /12 or smaller."
  }
}

variable "kubernetes_version" {
  description = "Currently supported OKE version, including v prefix."
  type        = string
  validation {
    condition     = can(regex("^v[0-9]+[.][0-9]+[.][0-9]+$", var.kubernetes_version))
    error_message = "Choose an explicit OKE version such as v1.34.2."
  }
}

variable "node_image_id" {
  description = "Regional OKE worker image OCID matching the Kubernetes version and AMD64 shape."
  type        = string
}

variable "workers" {
  description = "Fixed node capacity. Kubernetes scales pods within this budget."
  type = object({
    count      = number
    ocpus      = number
    memory_gib = number
  })
  default = { count = 1, ocpus = 2, memory_gib = 16 }
  validation {
    condition     = var.workers.count >= 1 && floor(var.workers.count) == var.workers.count && var.workers.ocpus >= 1 && var.workers.memory_gib >= var.workers.ocpus
    error_message = "Use at least one worker and provision CPU and memory for the maximum pod count."
  }
}
